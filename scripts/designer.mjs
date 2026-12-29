#!/usr/bin/env node
/**
 * scripts/designer.mjs
 *
 * `pnpm design [--port <n>]` — resolve config, doctor, build, watch, Expo preview.
 * `pnpm design:doctor` / `--check`  — verify setup only, no server.
 * `--build`                         — one validated build, no server or watcher.
 * `pnpm design:self` / `--self`     — the same loop for the tool's own UI: the
 *                                     workbench, its source and the generator.
 *
 * Config: design.config.json at repo root
 * {
 *   source:  "design/send-message.ts",
 *   out:     "examples/kit-preview/generated",
 *   preview: "examples/kit-preview",
 *   kitPath?: string   // path to the DS source package used by Metro at runtime
 *                      // AND for `ds kit extract`. env DESIGN_KIT_PATH overrides.
 *                      // Passed to Expo as DESIGN_KIT_PATH so Metro can resolve
 *                      // the live DS package (watchFolders + resolver alias).
 * }
 *
 * Status contract: writes <preview>/public/design-status.json after every build.
 * Metro serves public/ at root, so the file is reachable at /design-status.json.
 * Fields: { state: "building"|"ok"|"error", error?, durationMs?, ts }
 *
 * Last-good build: on a failed build the previous out/ is left untouched.
 *
 * Exports: loadConfig, writeStatus, buildAtomically, doctorChecks, shouldTrigger,
 * validateOutDir, isPortFree are exported for the test suite — real production logic,
 * not stubs. main() is guarded by an entrypoint check; importing never runs it.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { watch } from "node:fs/promises";
import { createServer } from "node:net";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

// ─── constants ────────────────────────────────────────────────────────────────

export const ROOT = resolve(fileURLToPath(import.meta.url), "../../");
export const CONFIG_FILE = join(ROOT, "design.config.json");
export const CLI_JS = join(ROOT, "packages/cli/dist/cli.js");
export const DEBOUNCE_MS = 400;
export const STATUS_FILENAME = "design-status.json";
export const DEFAULT_PORT = 8081;
/** Differs from DEFAULT_PORT so both previews can run at once. */
export const SELF_PORT = 8082;

// ─── pretty helpers ───────────────────────────────────────────────────────────

const c = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  cyan: "\x1b[36m",
};

function tag(color, label) {
  return `${color}${c.bold}[${label}]${c.reset}`;
}

export const T = {
  ok:    tag(c.green,  " ok  "),
  err:   tag(c.red,    " err "),
  warn:  tag(c.yellow, "warn "),
  info:  tag(c.cyan,   "info "),
  build: tag(c.cyan,   "build"),
  watch: tag(c.dim,    "watch"),
};

function log(prefix, ...args) {
  console.log(prefix, ...args);
}

// ─── config ───────────────────────────────────────────────────────────────────

/**
 * Load and resolve design.config.json.
 * @param {string} [configFile] - path to config file (defaults to ROOT/design.config.json)
 * @param {Record<string,string>} [env] - env overrides (defaults to process.env)
 * @returns resolved config or null on error
 */
export function loadConfig(configFile = CONFIG_FILE, env = process.env) {
  if (!existsSync(configFile)) {
    log(T.err, `design.config.json not found at ${configFile}`);
    log(T.info, "Create it:\n" + JSON.stringify(
      { source: "design/send-message.ts", out: "examples/kit-preview/generated", preview: "examples/kit-preview" },
      null, 2,
    ));
    return null;
  }
  let raw;
  try {
    raw = JSON.parse(readFileSync(configFile, "utf8"));
  } catch (e) {
    log(T.err, "design.config.json is not valid JSON:", e.message);
    return null;
  }
  const { source, out, preview, kitPath } = raw;
  if (!source || !out || !preview) {
    log(T.err, "design.config.json must have source, out, preview fields.");
    return null;
  }
  const root = dirname(resolve(configFile));
  const abs = (p) => (isAbsolute(p) ? p : join(root, p));
  return {
    source: abs(source),
    out: abs(out),
    preview: abs(preview),
    // kitPath: passed to Expo as DESIGN_KIT_PATH so Metro can resolve the live
    // DS package at runtime. Also used for `ds kit extract`.
    kitPath: env.DESIGN_KIT_PATH
      ? resolve(env.DESIGN_KIT_PATH)
      : kitPath
        ? abs(kitPath)
        : null,
    statusFile: join(abs(preview), "public", STATUS_FILENAME),
  };
}

/**
 * The tool developing itself: the workbench app, generated from its own design
 * source, inspecting the starter system. Generator changes count as source
 * changes, because they change both outputs.
 */
export function selfConfig(root = ROOT) {
  const at = (p) => join(root, p);
  return {
    source: at("design/tool.json"),
    out: at("design/tool-dist"),
    preview: at("examples/gallery"),
    kitPath: null,
    statusFile: at(`examples/gallery/public/${STATUS_FILENAME}`),
    also: [{ source: at("design/system.json"), out: at("design/dist") }],
    generatorDirs: ["schema", "validator", "compiler", "copy", "kit", "screens", "cli"].map((p) => at(`packages/${p}/src`)),
  };
}

// ─── out dir safety ───────────────────────────────────────────────────────────

/**
 * Validate that `out` is a safe, non-destructive output path.
 * Returns an error string if unsafe, null if ok.
 *
 * Rejects:
 *   - out equals repo root or any ancestor of root (would wipe the repo)
 *   - out equals the source file's parent directory (would delete source files)
 *   - out equals the preview directory (would delete the preview app)
 *   - out is a prefix/ancestor of source dir or preview (broader containment)
 */
export function validateOutDir(cfg, root = ROOT) {
  const { out, source, preview } = cfg;
  const sourceDir = dirname(source);

  function isSameOrAncestorOf(candidate, target) {
    if (candidate === target) return true;
    const prefix = candidate.endsWith("/") ? candidate : candidate + "/";
    return target.startsWith(prefix);
  }

  // out must not be root or an ancestor of root (e.g. "/", "/Users")
  if (isSameOrAncestorOf(out, root)) {
    return `out '${out}' would overwrite the repo root or an ancestor of it.`;
  }

  // out must not be the source directory
  if (isSameOrAncestorOf(out, sourceDir)) {
    return `out '${out}' overlaps the source directory '${sourceDir}' and would delete source files.`;
  }

  // out must not be the preview directory or an ancestor of it
  if (isSameOrAncestorOf(out, preview)) {
    return `out '${out}' overlaps the preview directory '${preview}'.`;
  }

  return null;
}

// ─── doctor ───────────────────────────────────────────────────────────────────

/**
 * Run prerequisite checks. Returns { ok: boolean, issues: string[] }.
 *
 * Hard failures (ok=false): node version, pnpm missing, config null/invalid,
 *   unsafe out dir, source missing, preview dir missing,
 *   expo not found after node_modules present.
 *
 * Soft warnings (ok stays true): CLI binary (always rebuilt on run),
 *   preview node_modules missing (auto-installed on run),
 *   kitPath/DESIGN_KIT_PATH set but path not found,
 *   kit.json missing in preview dir.
 */
export async function doctorChecks(cfg) {
  const issues = [];
  let ok = true;

  function fail(msg, hint) {
    log(T.err, msg);
    if (hint) log(T.info, hint);
    issues.push(msg);
    ok = false;
  }
  function warn(msg, hint) {
    log(T.warn, msg);
    if (hint) log(T.info, hint);
  }
  function pass(msg) {
    log(T.ok, msg);
  }

  // node version
  const nodeMajor = parseInt(process.versions.node.split(".")[0], 10);
  if (nodeMajor < 24) {
    fail(`Node >=24 required (found ${process.versions.node}).`, "Install: https://nodejs.org or use nvm/fnm");
  } else {
    pass(`Node ${process.versions.node}`);
  }

  // pnpm
  const pnpmPath = await which("pnpm");
  if (!pnpmPath) {
    fail("pnpm not found in PATH.", "Install: corepack enable && corepack prepare pnpm@latest --activate");
  } else {
    pass(`pnpm at ${pnpmPath}`);
  }

  // CLI build note (always rebuilt on run; doctor just informs)
  if (!existsSync(CLI_JS)) {
    warn("CLI not yet built — will be built automatically on first run.");
  } else {
    pass("CLI binary present (will be rebuilt on run to pick up changes)");
  }

  // config
  if (!cfg) {
    fail("design.config.json missing or invalid (see above).");
    return { ok, issues };
  }
  pass(`Config loaded: source=${cfg.source}`);

  // out dir safety
  const outErr = validateOutDir(cfg);
  if (outErr) {
    fail(`Unsafe out dir: ${outErr}`);
  } else {
    pass(`out dir is safe: ${cfg.out}`);
  }

  // source file
  if (!existsSync(cfg.source)) {
    fail(`source not found: ${cfg.source}`);
  } else {
    pass(`source exists`);
  }

  // preview dir
  if (!existsSync(cfg.preview)) {
    fail(`preview dir not found: ${cfg.preview}`, "Create it or update design.config.json preview field.");
  } else {
    pass(`preview dir exists`);

    // preview node_modules — soft: auto-installed on run
    const previewModules = join(cfg.preview, "node_modules");
    if (!existsSync(previewModules)) {
      warn("Preview dependencies not installed.", `Will install on run. Or: cd ${cfg.preview} && pnpm install`);
    } else {
      pass("Preview node_modules present");
      // expo reachable
      const expoLocal = join(cfg.preview, "node_modules/.bin/expo");
      if (existsSync(expoLocal)) {
        pass(`expo at ${expoLocal}`);
      } else {
        const expoGlobal = await which("expo");
        if (expoGlobal) {
          pass(`expo (global) at ${expoGlobal}`);
        } else {
          fail("expo CLI not found in node_modules or PATH.", `Run: cd ${cfg.preview} && pnpm install`);
        }
      }
    }
  }

  // The adapter owns provider/assets/runtime-kit checks. Some kits are npm
  // dependencies and need no filesystem kitPath at all.
  if (cfg.kitPath && !existsSync(cfg.kitPath)) {
    fail(`Configured runtime kitPath does not exist: ${cfg.kitPath}`,
      "Set DESIGN_KIT_PATH or kitPath to the installed design-system package.");
  }
  const adapter = await runPreviewHook(cfg, "design:doctor");
  if (!adapter.ok) fail(adapter.error);

  return { ok, issues };
}

export async function which(cmd) {
  return new Promise((res) => {
    const p = spawn("which", [cmd], { stdio: "pipe" });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("close", (code) => res(code === 0 ? out.trim() : null));
  });
}

// ─── port ─────────────────────────────────────────────────────────────────────

/**
 * Check whether a TCP port is free on localhost.
 * Resolves true if the port is available, false if already in use.
 */
export function isPortFree(port) {
  return new Promise((res) => {
    const server = createServer();
    server.once("error", () => res(false));
    server.once("listening", () => { server.close(); res(true); });
    server.listen(port, "127.0.0.1");
  });
}

// ─── build ────────────────────────────────────────────────────────────────────

/**
 * Build the CLI bundle (always, every startup — picks up schema/compiler changes).
 * This is cheap (~2–4 s) and ensures the launcher always uses an up-to-date CLI.
 */
export async function rebuildCli(root = ROOT) {
  return (await rebuildGenerator(root)).ok;
}

/** Same build, keeping the compiler output so a live preview can show it. */
export async function rebuildGenerator(root = ROOT) {
  log(T.build, "Rebuilding CLI…");
  const start = Date.now();
  const { code, output } = await new Promise((res) => {
    let output = "";
    const p = spawn("pnpm", ["--filter", "@components/cli", "build"], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    p.stdout.on("data", (d) => { output += d; process.stdout.write(d); });
    p.stderr.on("data", (d) => { output += d; process.stderr.write(d); });
    p.on("close", (code) => res({ code, output }));
    p.on("error", (e) => res({ code: 1, output: e.message }));
  });
  if (code !== 0) {
    log(T.err, "CLI build failed. Run: pnpm --filter @components/cli build");
    const plain = output.replace(/\x1b\[[0-9;]*m/g, "");
    // Lead with the compiler's message: the preview banner shows the first line.
    const at = plain.search(/^.*\bERROR\b/m);
    return { ok: false, error: `The generator does not compile.\n${plain.slice(Math.max(at, 0)).trim()}`, durationMs: Date.now() - start };
  }
  log(T.ok, "CLI ready.");
  return { ok: true, durationMs: Date.now() - start };
}

/**
 * Install preview dependencies non-interactively.
 * Frozen-lockfile only — never mutates the lockfile in an automated run.
 * If the lockfile is out of sync the developer must fix it manually.
 *
 * A preview-local lockfile is the standalone-install signal unless the package
 * declares workspace: dependencies or is itself a workspace root. Those cases
 * keep normal workspace installation so sibling dependencies still resolve.
 *
 * Postcondition: after a successful exit we verify that the expo binary
 * is present. A workspace-scoped install exits 0 but leaves the preview
 * node_modules absent; we catch that and report a clear error.
 *
 * Incomplete existing node_modules (directory present but expo missing) are
 * treated the same as absent — the install runs again.
 *
 * @param {string} previewDir
 * @param {function(string[], string): Promise<number>} [_runPnpm] - injectable for tests
 */
export async function ensurePreviewDeps(previewDir, _runPnpm = runPnpm) {
  const nm = join(previewDir, "node_modules");
  const expoBin = join(nm, ".bin", "expo");

  // Fast path: fully installed (node_modules present AND expo binary exists)
  if (existsSync(nm) && existsSync(expoBin)) return true;

  if (existsSync(nm)) {
    log(T.warn, "Preview node_modules present but expo binary missing — reinstalling…");
  } else {
    log(T.info, "Installing preview dependencies (this runs once)…");
  }

  let pkg = {};
  const packageFile = join(previewDir, "package.json");
  if (existsSync(packageFile)) {
    try {
      pkg = JSON.parse(readFileSync(packageFile, "utf8"));
      if (!pkg || typeof pkg !== "object" || Array.isArray(pkg)) throw new Error("Expected a package object");
    }
    catch (error) { log(T.err, `Invalid preview package.json: ${error.message}`); return false; }
  }
  const dependencyGroups = [pkg.dependencies, pkg.devDependencies, pkg.optionalDependencies, pkg.peerDependencies];
  const needsWorkspace = dependencyGroups.some((group) =>
    Object.values(group ?? {}).some((version) => typeof version === "string" && version.startsWith("workspace:")));
  const isStandalone = existsSync(join(previewDir, "pnpm-lock.yaml")) &&
    !existsSync(join(previewDir, "pnpm-workspace.yaml")) && !needsWorkspace;
  const installArgs = isStandalone
    ? ["install", "--frozen-lockfile", "--ignore-workspace"]
    : ["install", "--frozen-lockfile"];

  const code = await _runPnpm(installArgs, previewDir);
  if (code !== 0) {
    log(T.err, [
      `pnpm ${installArgs.join(" ")} failed in ${previewDir}.`,
      "The lockfile may be out of sync. Review it manually before retrying:",
      `  cd ${JSON.stringify(previewDir)} && pnpm install${isStandalone ? " --ignore-workspace" : ""}`,
    ].join("\n"));
    return false;
  }

  // Postcondition: verify expo binary actually landed — a workspace-scoped
  // install exits 0 but never creates the local node_modules.
  if (!existsSync(expoBin)) {
    log(T.err, [
      `pnpm install exited 0 but expo binary not found at ${expoBin}.`,
      "The preview app may be excluded from the workspace and needs --ignore-workspace.",
      `  cd ${previewDir} && pnpm install --ignore-workspace`,
    ].join("\n"));
    return false;
  }

  log(T.ok, "Preview deps installed.");
  return true;
}

export async function runPreviewHook(cfg, name, outDir = cfg.out) {
  const packageFile = join(cfg.preview, "package.json");
  if (!existsSync(packageFile)) return { ok: true };
  let pkg;
  try { pkg = JSON.parse(readFileSync(packageFile, "utf8")); }
  catch (error) { return { ok: false, error: `Invalid preview package.json: ${error.message}` }; }
  if (!pkg.scripts?.[name]) return { ok: true };
  const env = { ...process.env, DESIGN_OUT_DIR: outDir };
  delete env.CI;
  if (cfg.kitPath) env.DESIGN_KIT_PATH = cfg.kitPath;
  return new Promise((res) => {
    let output = "";
    const child = spawn("pnpm", ["--silent", "run", name], {
      cwd: cfg.preview, env, stdio: ["ignore", "pipe", "pipe"],
    });
    registerChild(child);
    child.stdout.on("data", (data) => { output += data; process.stdout.write(data); });
    child.stderr.on("data", (data) => { output += data; process.stderr.write(data); });
    child.on("error", (error) => res({ ok: false, error: `${name}: ${error.message}` }));
    child.on("close", (code) => res(code === 0 ? { ok: true } : {
      ok: false, error: `${name} failed (exit ${code})\n${output.trim()}`,
    }));
  });
}

function runPnpm(args, cwd) {
  return new Promise((res) => {
    const p = spawn("pnpm", args, { cwd, stdio: "inherit", shell: false });
    p.on("close", res);
    p.on("error", (e) => { log(T.err, "pnpm error:", e.message); res(1); });
  });
}

/**
 * Atomically build the design source into cfg.out.
 * Builds into <out>.<pid>.__building__, renames to <out> on success.
 * On failure removes the temp dir and leaves <out> untouched (last-good).
 *
 * Note: kitPath is NOT forwarded to ds build as a CLI flag — the ds CLI reads
 * kit from the source file's embedded `kit` field. kitPath is passed to Expo
 * as DESIGN_KIT_PATH for Metro runtime resolution.
 *
 * @param {object} cfg - resolved config
 * @param {string} [cliJs] - path to cli.js (injectable for tests)
 * @returns {{ ok: boolean, error?: string, durationMs: number }}
 */
export async function buildAtomically(cfg, cliJs = CLI_JS) {
  // Unique per process: a one-shot --build may overlap a running watcher.
  const tmp = `${cfg.out}.${process.pid}.__building__`;
  if (existsSync(tmp)) rmSync(tmp, { recursive: true, force: true });

  const args = [cliJs, "build", cfg.source, "--out", tmp];
  const start = Date.now();
  log(T.build, "Building…");

  const { code, stderr } = await runNode(args, ROOT);

  if (code !== 0) {
    if (existsSync(tmp)) rmSync(tmp, { recursive: true, force: true });
    const msg = stderr.trim() || "(build exited non-zero with no stderr output)";
    log(T.err, "Build failed:");
    console.error(msg);
    return { ok: false, error: msg, durationMs: Date.now() - start };
  }

  // Prepare runtime kit imports from the validated staged output before
  // replacing the last good source package. The adapter must write atomically.
  const prepared = await runPreviewHook(cfg, "design:prepare", tmp);
  if (!prepared.ok) {
    rmSync(tmp, { recursive: true, force: true });
    return { ok: false, error: prepared.error, durationMs: Date.now() - start };
  }

  if (existsSync(cfg.out)) rmSync(cfg.out, { recursive: true, force: true });
  renameSync(tmp, cfg.out);
  log(T.ok, `Build succeeded in ${Date.now() - start}ms → ${cfg.out}`);
  return { ok: true, durationMs: Date.now() - start };
}

/** Build the main target, then any others that belong to it. Stops at the first failure. */
export async function buildAll(cfg, cliJs = CLI_JS) {
  let durationMs = 0;
  for (const target of [cfg, ...(cfg.also ?? [])]) {
    const result = await buildAtomically({ ...cfg, source: target.source, out: target.out }, cliJs);
    durationMs += result.durationMs;
    if (!result.ok) {
      const error = cfg.also ? `${basename(target.source)}: ${result.error}` : result.error;
      return { ok: false, error, durationMs };
    }
  }
  return { ok: true, durationMs };
}

function runNode(args, cwd) {
  return new Promise((res) => {
    let stderr = "";
    const p = spawn(process.execPath, args, { cwd, stdio: ["ignore", "inherit", "pipe"] });
    p.stderr.on("data", (d) => { const s = d.toString(); process.stderr.write(s); stderr += s; });
    p.on("close", (code) => res({ code, stderr }));
    p.on("error", (e) => { stderr += e.message; res({ code: 1, stderr }); });
  });
}

// ─── status file ──────────────────────────────────────────────────────────────

/**
 * Write build status to <preview>/public/design-status.json.
 * Metro serves public/ at root, resolving at /design-status.json.
 * @param {string} statusFile
 * @param {{ state: "building"|"ok"|"error", error?: string, durationMs?: number }} payload
 */
export function writeStatus(statusFile, payload) {
  try {
    mkdirSync(dirname(statusFile), { recursive: true });
    writeFileSync(statusFile, JSON.stringify({ ...payload, ts: Date.now() }, null, 2));
  } catch (e) {
    log(T.warn, "Could not write status file:", e.message);
  }
}

// ─── expo preview ─────────────────────────────────────────────────────────────

/**
 * Launch `expo start --web --port <port>` in the preview directory.
 *
 * Non-interactive approach: close stdin (stdio[0] = 'ignore') so Expo cannot
 * read keypress commands. Metro/HMR uses WebSockets and is unaffected by stdin.
 * We deliberately avoid CI=1 (can cause Expo to exit after QR code) and
 * --non-interactive (not reliably supported across all expo 58 installs).
 * EXPO_NO_REDIRECT_APP_URL=1 suppresses the Expo Go redirect prompt.
 *
 * kitPath is forwarded as DESIGN_KIT_PATH so the preview kit's metro.config.js
 * can resolve the live DS source package at Metro startup.
 *
 * @param {string} previewDir
 * @param {number} port
 * @param {string|null} kitPath
 */
export function launchExpo(previewDir, port, kitPath) {
  log(T.info, `Starting Expo web preview on port ${port}…`);
  const expoLocal = join(previewDir, "node_modules/.bin/expo");
  const expo = existsSync(expoLocal) ? expoLocal : "expo";

  const env = {
    ...process.env,
    EXPO_NO_REDIRECT_APP_URL: "1",
  };
  // Agent shells often inherit CI=1. Expo treats it as a request to disable
  // file watching, which would silently break the designer's live edit loop.
  delete env.CI;
  if (kitPath) {
    env.DESIGN_KIT_PATH = kitPath;
    log(T.info, `Passing DESIGN_KIT_PATH=${kitPath} to Metro`);
  }

  // stdin: 'ignore' prevents Expo's interactive keypress menu from activating.
  // HMR (WebSocket) is not affected.
  const p = spawn(expo, ["start", "--web", "--localhost", "--port", String(port)], {
    cwd: previewDir,
    stdio: ["ignore", "inherit", "inherit"],
    env,
  });

  p.on("error", (e) => {
    log(T.err, "Expo launch error:", e.message);
  });

  return p;
}

// ─── watcher ──────────────────────────────────────────────────────────────────

/**
 * Decide whether a filesystem event filename should trigger a rebuild.
 *
 * Rules (all must pass):
 *  - filename must be truthy
 *  - must not be inside node_modules
 *  - must not be the status file
 *  - must not be inside outDir or its .__building__ staging dirs (prevents rebuild loops)
 *  - must have a source-code extension (.ts .tsx .json .mjs .js)
 *
 * @param {string|null|undefined} filename
 * @param {string} outDir   - absolute path to build output dir (cfg.out)
 * @param {string} watchDir - absolute path of the directory being watched
 * @returns {boolean}
 */
export function shouldTrigger(filename, outDir, watchDir) {
  if (!filename) return false;
  if (filename.includes("node_modules")) return false;
  if (filename.endsWith(STATUS_FILENAME)) return false;

  const absFilename = isAbsolute(filename) ? filename : join(watchDir, filename);
  const normalOut = outDir.endsWith("/") ? outDir : outDir + "/";
  if (absFilename.startsWith(normalOut)) return false;
  if (absFilename.startsWith(outDir + ".") && absFilename.includes(".__building__/")) return false;

  const ext = filename.slice(filename.lastIndexOf("."));
  return [".ts", ".tsx", ".json", ".mjs", ".js"].includes(ext);
}

/**
 * What a change to `filename` in `dir` requires: "generator", "design" or null.
 * With generatorDirs (self mode) only the exact sources count inside design/,
 * so editing an unrelated design does not rebuild the workbench.
 */
export function changeKind(cfg, dir, filename) {
  if (!shouldTrigger(filename, cfg.out, dir)) return null;
  if (!cfg.generatorDirs) return "design";
  if (cfg.generatorDirs.includes(dir)) return /\.test\.tsx?$/.test(filename) ? null : "generator";
  const file = join(dir, filename);
  return [cfg, ...(cfg.also ?? [])].some((t) => t.source === file) ? "design" : null;
}

/**
 * Watch source dir (and optionally kitPath dir) for changes.
 * Debounces at DEBOUNCE_MS and serializes builds (queues one pending).
 */
export async function startWatch(cfg, onBuildStart, onBuild) {
  const dirsToWatch = new Set();
  dirsToWatch.add(dirname(cfg.source));
  for (const dir of cfg.generatorDirs ?? []) dirsToWatch.add(dir);
  if (cfg.kitPath && existsSync(cfg.kitPath)) {
    const stat = statSync(cfg.kitPath);
    dirsToWatch.add(stat.isDirectory() ? cfg.kitPath : dirname(cfg.kitPath));
  }

  let debounceTimer = null;
  let building = false;
  let pendingBuild = false;
  let generatorStale = false;

  async function triggerBuild() {
    if (building) { pendingBuild = true; return; }
    building = true;
    pendingBuild = false;
    onBuildStart();
    try {
      if (generatorStale) {
        generatorStale = false;
        const generator = await rebuildGenerator();
        if (!generator.ok) {
          generatorStale = true; // no usable CLI until this compiles
          onBuild(generator);
          return;
        }
      }
      onBuild(await buildAll(cfg));
    } finally {
      building = false;
      if (pendingBuild) { pendingBuild = false; triggerBuild(); }
    }
  }

  for (const dir of dirsToWatch) {
    log(T.watch, `Watching ${dir}`);
    (async () => {
      try {
        const watcher = watch(dir, { recursive: true });
        for await (const event of watcher) {
          const kind = changeKind(cfg, dir, event.filename);
          if (kind) {
            if (kind === "generator") generatorStale = true;
            clearTimeout(debounceTimer);
            debounceTimer = setTimeout(triggerBuild, DEBOUNCE_MS);
          }
        }
      } catch (e) {
        if (e.code !== "ABORT_ERR") log(T.warn, `Watch error on ${dir}:`, e.message);
      }
    })();
  }
}

// ─── child cleanup ────────────────────────────────────────────────────────────

const children = new Set();

export function registerChild(proc) {
  children.add(proc);
  proc.on("close", () => children.delete(proc));
}

let shuttingDown = false;
export function cleanup(signal, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  log(T.info, `\nReceived ${signal}, shutting down…`);
  for (const p of children) { try { p.kill("SIGTERM"); } catch {} }
  setTimeout(() => process.exit(exitCode), 500);
}

// ─── main ─────────────────────────────────────────────────────────────────────

async function main() {
  const { values: flags } = parseArgs({
    args: process.argv.slice(2),
    options: {
      check:  { type: "boolean" },
      doctor: { type: "boolean" },
      build:  { type: "boolean" },
      self:   { type: "boolean" },
      port:   { type: "string", short: "p" },
      help:   { type: "boolean", short: "h" },
    },
    allowPositionals: true,
    strict: false,
  });

  if (flags.help) {
    console.log(`
pnpm design [--port <n>]  Build, watch, and serve the design preview.
pnpm design:self          The same loop for the tool's own UI (default port ${SELF_PORT}).
pnpm design:doctor        Check prerequisites and config; exit 0/1.
  --check / --doctor      Same as design:doctor (non-interactive).
  --build                 Build the configured source once and exit 0/1.
  --port / -p <n>         Port for Expo web (default: ${DEFAULT_PORT}).
`);
    process.exit(0);
  }

  const CHECK_ONLY = !!(flags.check || flags.doctor);

  // Parse and validate port
  let port = flags.self ? SELF_PORT : DEFAULT_PORT;
  if (flags.port !== undefined) {
    const n = Number(flags.port);
    if (!Number.isInteger(n) || n < 1 || n > 65535) {
      console.error(`${T.err} --port must be an integer between 1 and 65535 (got: ${flags.port})`);
      process.exit(1);
    }
    port = n;
  }

  console.log(`\n${c.bold}${c.cyan}◆ designer${c.reset}  design system builder + preview\n`);

  const cfg = flags.self ? selfConfig() : loadConfig();
  // Lets a client tell which preview it reached on a port.
  const target = flags.self ? "self" : "design";
  const publish = (payload) => writeStatus(cfg.statusFile, { target, ...payload });
  const { ok: doctorOk } = await doctorChecks(cfg);

  if (CHECK_ONLY) {
    console.log();
    if (doctorOk) {
      log(T.ok, "All checks passed.");
      process.exit(0);
    } else {
      log(T.err, "Some checks failed. Fix the issues above and retry.");
      process.exit(1);
    }
  }

  if (!cfg) {
    log(T.err, "Cannot continue without valid config.");
    process.exit(1);
  }

  if (!doctorOk) {
    log(T.err, "Prerequisite checks failed. Run pnpm design:doctor for details.");
    process.exit(1);
  }

  // Always rebuild CLI on startup to pick up schema/compiler changes
  if (!(await rebuildCli())) process.exit(1);

  if (flags.build) {
    publish({ state: "building" });
    const result = await buildAll(cfg);
    publish(
      result.ok
        ? { state: "ok", durationMs: result.durationMs }
        : { state: "error", error: result.error, durationMs: result.durationMs },
    );
    process.exit(result.ok ? 0 : 1);
  }

  // Ensure preview deps (frozen-lockfile only)
  if (!(await ensurePreviewDeps(cfg.preview))) process.exit(1);

  // Check port availability before launching Expo
  if (!(await isPortFree(port))) {
    log(T.err, `Port ${port} is already in use.`);
    log(T.info, `Stop your existing preview, or choose a different port with --port <n>.`);
    process.exit(1);
  }

  process.on("SIGINT",  () => cleanup("SIGINT"));
  process.on("SIGTERM", () => cleanup("SIGTERM"));

  // Initial build
  const initResult = await buildAll(cfg);
  publish(
    initResult.ok
      ? { state: "ok", durationMs: initResult.durationMs }
      : { state: "error", error: initResult.error, durationMs: initResult.durationMs },
  );

  if (!initResult.ok) {
    if (!existsSync(cfg.out)) {
      log(T.err, "No last-good build exists yet. Fix the reported source error and run pnpm design again.");
      process.exit(1);
    }
    log(T.warn, "Initial build failed — showing the last good build with the error report.");
  }

  // Launch Expo (kitPath forwarded as DESIGN_KIT_PATH for Metro runtime)
  const expo = launchExpo(cfg.preview, port, cfg.kitPath);
  registerChild(expo);
  expo.once("close", (code) => {
    if (!shuttingDown) {
      log(T.err, `Preview server stopped (exit ${code}). Fix the server error above and run pnpm design again.`);
      cleanup("preview exit", code || 1);
    }
  });

  // Watch for changes
  await startWatch(
    cfg,
    () => {
      publish({ state: "building" });
      log(T.build, "Change detected, rebuilding…");
    },
    (result) => {
      publish(
        result.ok
          ? { state: "ok", durationMs: result.durationMs }
          : { state: "error", error: result.error, durationMs: result.durationMs },
      );
      if (result.ok) {
        log(T.ok, "Design updated — preview will refresh.");
      } else {
        log(T.err, "Build error — keeping last good build. Fix the source and save again.");
      }
    },
  );
}

// Only run when this file is the direct entrypoint, not on import.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(T.err, "Unexpected error:", e);
    process.exit(1);
  });
}
