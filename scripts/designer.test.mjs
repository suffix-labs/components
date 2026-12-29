/**
 * scripts/designer.test.mjs
 *
 * Tests for the designer launcher. Imports the real production helpers from
 * designer.mjs — no reimplementation. buildAtomically tests use injected fake
 * CLI scripts (tiny node one-liners in tmp dirs) to exercise the atomic swap
 * logic without touching the real ds build toolchain.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  chmodSync,
} from "node:fs";
import { once } from "node:events";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

import {
  loadConfig,
  buildAll,
  changeKind,
  selfConfig,
  writeStatus,
  buildAtomically,
  doctorChecks,
  shouldTrigger,
  validateOutDir,
  isPortFree,
  STATUS_FILENAME,
  DEFAULT_PORT,
  runPreviewHook,
  launchExpo,
  ensurePreviewDeps,
} from "./designer.mjs";

describe("preview adapter lifecycle", () => {
  it("uses a non-hidden public status filename that Expo can serve", () => {
    expect(STATUS_FILENAME).toBe("design-status.json");
    const previewSource = readFileSync(new URL("../packages/preview/src/PreviewApp.tsx", import.meta.url), "utf8");
    expect(previewSource).toContain(`fetch('/${STATUS_FILENAME}'`);
  });
  let root;
  beforeEach(() => { root = tmpDir(); });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  it("passes runtime kit and staged output to the actual adapter script", async () => {
    const output = join(root, "staged");
    writeFileSync(join(root, "hook.cjs"), `require('node:fs').writeFileSync('received.json', JSON.stringify({kit:process.env.DESIGN_KIT_PATH,out:process.env.DESIGN_OUT_DIR}))`);
    writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { "design:prepare": "node hook.cjs" } }));
    const result = await runPreviewHook({ preview: root, out: "unused", kitPath: root }, "design:prepare", output);
    expect(result.ok).toBe(true);
    expect(JSON.parse(readFileSync(join(root, "received.json"), "utf8"))).toEqual({kit:root,out:output});
  });

  it("retains the previous generated package when adapter preparation fails", async () => {
    const out = join(root, "generated");
    mkdirSync(out);
    writeFileSync(join(out, "index.ts"), "last good");
    writeFileSync(join(root, "hook.cjs"), `console.error('Missing kit export: Badge');process.exit(1)`);
    writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { "design:prepare": "node hook.cjs" } }));
    const result = await buildAtomically({ preview: root, out, source: "unused", kitPath: null }, writeFakeCli(root));
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Missing kit export: Badge");
    expect(readFileSync(join(out, "index.ts"), "utf8")).toBe("last good");
    expect(readdirSync(root).filter((f) => f.includes("__building__"))).toEqual([]);
  });

  it("launches real child with CI removed, localhost and configured port", async () => {
    const bin = join(root, "node_modules/.bin");
    mkdirSync(bin, { recursive: true });
    const executable = join(bin, "expo");
    writeFileSync(executable, `#!${process.execPath}\nrequire('node:fs').writeFileSync('launch.json',JSON.stringify({ci:process.env.CI??null,kit:process.env.DESIGN_KIT_PATH,args:process.argv.slice(2)}))`);
    chmodSync(executable, 0o755);
    const oldCI = process.env.CI;
    process.env.CI = "1";
    try {
      const child = launchExpo(root, 3027, root);
      const [code] = await once(child, "close");
      expect(code).toBe(0);
      expect(JSON.parse(readFileSync(join(root, "launch.json"), "utf8"))).toEqual({ci:null,kit:root,args:["start","--web","--localhost","--port","3027"]});
    } finally {
      if (oldCI === undefined) delete process.env.CI;
      else process.env.CI = oldCI;
    }
  });
});

describe("designer CLI arguments", () => {
  it.each(["3027garbage", "0", "65536", "1.5"])("rejects invalid port %s before any build", (port) => {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL("./designer.mjs", import.meta.url)), "--port", port], {encoding:"utf8"});
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("--port must be an integer");
    expect(result.stdout).not.toContain("Building");
  });
});

// ─── tmp helpers ──────────────────────────────────────────────────────────────

function tmpDir() {
  return mkdtempSync(join(tmpdir(), "designer-test-"));
}

function writeConfig(dir, cfg) {
  writeFileSync(join(dir, "design.config.json"), JSON.stringify(cfg));
}

/** Fake CLI that exits 0 and writes a minimal index.ts to --out. */
function writeFakeCli(dir, { exitCode = 0, writeOutput = true } = {}) {
  const path = join(dir, "fake-cli.mjs");
  writeFileSync(path, [
    "import { mkdirSync, writeFileSync } from 'node:fs';",
    "import { parseArgs } from 'node:util';",
    "const { values } = parseArgs({ args: process.argv.slice(2), options: { out: { type: 'string' } }, allowPositionals: true, strict: false });",
    `if (${exitCode} !== 0) { process.stderr.write('fake build error\\n'); process.exit(${exitCode}); }`,
    writeOutput
      ? "if (values.out) { mkdirSync(values.out, { recursive: true }); writeFileSync(values.out + '/index.ts', '// generated'); }"
      : "",
    `process.exit(${exitCode});`,
  ].join("\n"));
  return path;
}

// ─── loadConfig ───────────────────────────────────────────────────────────────

describe("loadConfig", () => {
  let root;
  beforeEach(() => { root = tmpDir(); });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  it("returns null when config file missing", () => {
    expect(loadConfig(join(root, "design.config.json"), {})).toBeNull();
  });

  it("returns null for invalid JSON", () => {
    writeFileSync(join(root, "design.config.json"), "{ bad json");
    expect(loadConfig(join(root, "design.config.json"), {})).toBeNull();
  });

  it("returns null when required fields missing", () => {
    writeConfig(root, { source: "design/foo.ts" });
    expect(loadConfig(join(root, "design.config.json"), {})).toBeNull();
  });

  it("returns null for empty-string required fields", () => {
    writeConfig(root, { source: "", out: "out", preview: "prev" });
    expect(loadConfig(join(root, "design.config.json"), {})).toBeNull();
  });

  it("resolves relative paths relative to config file location", () => {
    writeConfig(root, { source: "design/foo.ts", out: "kits/sample/gen", preview: "kits/sample" });
    const cfg = loadConfig(join(root, "design.config.json"), {});
    expect(cfg.source).toBe(join(root, "design/foo.ts"));
    expect(cfg.out).toBe(join(root, "kits/sample/gen"));
    expect(cfg.preview).toBe(join(root, "kits/sample"));
  });

  it("accepts absolute paths in config", () => {
    const absSource = join(root, "design/foo.ts");
    writeConfig(root, { source: absSource, out: join(root, "out"), preview: join(root, "prev") });
    const cfg = loadConfig(join(root, "design.config.json"), {});
    expect(cfg.source).toBe(absSource);
  });

  it("statusFile is inside preview/public/ — not generated/", () => {
    writeConfig(root, { source: "design/foo.ts", out: "kits/sample/generated", preview: "kits/sample" });
    const cfg = loadConfig(join(root, "design.config.json"), {});
    expect(cfg.statusFile).toBe(join(root, "kits/sample/public", STATUS_FILENAME));
    expect(cfg.statusFile).not.toContain("generated");
  });

  it("env DESIGN_KIT_PATH overrides config kitPath", () => {
    writeConfig(root, { source: "design/foo.ts", out: "out", preview: "prev", kitPath: "kit/from-config" });
    const cfg = loadConfig(join(root, "design.config.json"), { DESIGN_KIT_PATH: "/abs/kit" });
    expect(cfg.kitPath).toBe("/abs/kit");
  });

  it("uses config kitPath when env not set", () => {
    writeConfig(root, { source: "design/foo.ts", out: "out", preview: "prev", kitPath: "kit/rel" });
    const cfg = loadConfig(join(root, "design.config.json"), {});
    expect(cfg.kitPath).toBe(join(root, "kit/rel"));
  });

  it("kitPath is null when neither env nor config provide it", () => {
    writeConfig(root, { source: "design/foo.ts", out: "out", preview: "prev" });
    const cfg = loadConfig(join(root, "design.config.json"), {});
    expect(cfg.kitPath).toBeNull();
  });

  it("resolves from nested config file location, not cwd", () => {
    const sub = join(root, "sub/nested");
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(sub, "design.config.json"),
      JSON.stringify({ source: "../../design/foo.ts", out: "../../out", preview: "../../prev" }));
    const cfg = loadConfig(join(sub, "design.config.json"), {});
    expect(cfg.source).toBe(resolve(sub, "../../design/foo.ts"));
  });
});

// ─── validateOutDir ───────────────────────────────────────────────────────────

describe("validateOutDir", () => {
  it("returns null for a normal safe output path", () => {
    const cfg = {
      out: "/repo/examples/kits/sample/generated",
      source: "/repo/design/foo.ts",
      preview: "/repo/examples/kits/sample",
    };
    expect(validateOutDir(cfg, "/repo")).toBeNull();
  });

  it("rejects out equal to repo root", () => {
    const cfg = { out: "/repo", source: "/repo/design/foo.ts", preview: "/repo/preview" };
    expect(validateOutDir(cfg, "/repo")).toMatch(/repo root/);
  });

  it("rejects out that is an ancestor of repo root", () => {
    const cfg = { out: "/", source: "/repo/design/foo.ts", preview: "/repo/preview" };
    expect(validateOutDir(cfg, "/repo")).toMatch(/ancestor/);
  });

  it("rejects out equal to source directory", () => {
    const cfg = { out: "/repo/design", source: "/repo/design/foo.ts", preview: "/repo/preview" };
    expect(validateOutDir(cfg, "/repo")).toMatch(/source directory/);
  });

  it("rejects out that is an ancestor of source directory", () => {
    const cfg = { out: "/repo", source: "/repo/design/sub/foo.ts", preview: "/repo/preview" };
    expect(validateOutDir(cfg, "/other")).toMatch(/source directory/);
  });

  it("rejects out equal to preview directory", () => {
    const cfg = { out: "/repo/examples/kits/sample", source: "/repo/design/foo.ts", preview: "/repo/examples/kits/sample" };
    expect(validateOutDir(cfg, "/repo")).toMatch(/preview directory/);
  });

  it("rejects out that is a prefix ancestor of preview", () => {
    const cfg = { out: "/repo/examples", source: "/repo/design/foo.ts", preview: "/repo/examples/kits/sample" };
    expect(validateOutDir(cfg, "/other")).toMatch(/preview directory/);
  });

  it("allows out that shares a path prefix with preview but is different", () => {
    // /repo/examples/kits/sample/generated is NOT an ancestor of /repo/examples/kits/sample
    const cfg = {
      out: "/repo/examples/kits/sample/generated",
      source: "/repo/design/foo.ts",
      preview: "/repo/examples/kits/sample",
    };
    expect(validateOutDir(cfg, "/other")).toBeNull();
  });
});

// ─── writeStatus ──────────────────────────────────────────────────────────────

describe("writeStatus", () => {
  let root;
  beforeEach(() => { root = tmpDir(); });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  it("writes ok status with correct fields", () => {
    const sf = join(root, "public", STATUS_FILENAME);
    writeStatus(sf, { state: "ok", durationMs: 42 });
    const s = JSON.parse(readFileSync(sf, "utf8"));
    expect(s.state).toBe("ok");
    expect(s.durationMs).toBe(42);
    expect(typeof s.ts).toBe("number");
  });

  it("writes error status with error field", () => {
    const sf = join(root, "public", STATUS_FILENAME);
    writeStatus(sf, { state: "error", error: "bad token", durationMs: 7 });
    const s = JSON.parse(readFileSync(sf, "utf8"));
    expect(s.state).toBe("error");
    expect(s.error).toBe("bad token");
  });

  it("writes building status without durationMs", () => {
    const sf = join(root, "public", STATUS_FILENAME);
    writeStatus(sf, { state: "building" });
    const s = JSON.parse(readFileSync(sf, "utf8"));
    expect(s.state).toBe("building");
    expect(s.durationMs).toBeUndefined();
    expect(typeof s.ts).toBe("number");
  });

  it("creates parent directories if missing", () => {
    const sf = join(root, "deep/nested/public", STATUS_FILENAME);
    writeStatus(sf, { state: "ok", durationMs: 1 });
    expect(existsSync(sf)).toBe(true);
  });

  it("produces valid JSON", () => {
    const sf = join(root, "public", STATUS_FILENAME);
    writeStatus(sf, { state: "ok", durationMs: 1 });
    expect(() => JSON.parse(readFileSync(sf, "utf8"))).not.toThrow();
  });
});

// ─── buildAtomically ──────────────────────────────────────────────────────────

describe("buildAtomically", () => {
  let root, cliDir;
  beforeEach(() => {
    root = tmpDir();
    cliDir = tmpDir();
    mkdirSync(join(root, "design"), { recursive: true });
    mkdirSync(join(root, "preview"), { recursive: true });
    writeFileSync(join(root, "design/foo.ts"), "export default {}");
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(cliDir, { recursive: true, force: true });
  });

  function cfg() {
    return {
      source: join(root, "design/foo.ts"),
      out: join(root, "out"),
      preview: join(root, "preview"),
      kitPath: null,
      statusFile: join(root, "preview/public", STATUS_FILENAME),
    };
  }

  it("creates out dir on successful build", async () => {
    const cli = writeFakeCli(cliDir);
    const result = await buildAtomically(cfg(), cli);
    expect(result.ok).toBe(true);
    expect(existsSync(join(root, "out/index.ts"))).toBe(true);
    expect(typeof result.durationMs).toBe("number");
  });

  it("does not modify out on failed build (last-good retained)", async () => {
    const goodCli = writeFakeCli(cliDir);
    await buildAtomically(cfg(), goodCli);
    const before = readFileSync(join(root, "out/index.ts"), "utf8");

    const failCli = writeFakeCli(cliDir, { exitCode: 1, writeOutput: false });
    const failResult = await buildAtomically(cfg(), failCli);

    expect(failResult.ok).toBe(false);
    expect(typeof failResult.error).toBe("string");
    expect(existsSync(join(root, "out/index.ts"))).toBe(true);
    expect(readFileSync(join(root, "out/index.ts"), "utf8")).toBe(before);
  });

  it("does not leave stale __building__ dir on failure", async () => {
    const failCli = writeFakeCli(cliDir, { exitCode: 1, writeOutput: false });
    await buildAtomically(cfg(), failCli);
    expect(readdirSync(root).filter((f) => f.includes("__building__"))).toEqual([]);
  });

  it("recovery: failed then successful build updates out", async () => {
    const goodCli = writeFakeCli(cliDir);
    await buildAtomically(cfg(), goodCli);

    const failCli = writeFakeCli(cliDir, { exitCode: 1, writeOutput: false });
    await buildAtomically(cfg(), failCli);

    const goodCli2 = writeFakeCli(cliDir, { exitCode: 0, writeOutput: true });
    const r = await buildAtomically(cfg(), goodCli2);
    expect(r.ok).toBe(true);
    expect(existsSync(join(root, "out/index.ts"))).toBe(true);
  });

  it("does NOT forward kitPath as a --kit flag (no such CLI flag exists)", async () => {
    // CLI that exits 1 if it receives --kit
    const noKitCli = join(cliDir, "no-kit-cli.mjs");
    writeFileSync(noKitCli, [
      "import { mkdirSync, writeFileSync } from 'node:fs';",
      "import { parseArgs } from 'node:util';",
      "const { values } = parseArgs({ args: process.argv.slice(2), options: { out: { type: 'string' }, kit: { type: 'string' } }, allowPositionals: true, strict: false });",
      "if (values.kit) { process.stderr.write('--kit was passed but must not be\\n'); process.exit(1); }",
      "if (values.out) { mkdirSync(values.out, { recursive: true }); writeFileSync(values.out + '/index.ts', '// ok'); }",
    ].join("\n"));
    const cfgWithKit = { ...cfg(), kitPath: "/some/kit/path" };
    const r = await buildAtomically(cfgWithKit, noKitCli);
    expect(r.ok).toBe(true);
  });
});

// ─── shouldTrigger ────────────────────────────────────────────────────────────

describe("shouldTrigger", () => {
  const outDir   = "/repo/kits/sample/generated";
  const watchDir = "/repo/design";

  it("returns true for a .ts file in the watched dir", () => {
    expect(shouldTrigger("system.ts", outDir, watchDir)).toBe(true);
  });

  it("returns true for .tsx, .json, .mjs, .js files", () => {
    for (const ext of [".tsx", ".json", ".mjs", ".js"]) {
      expect(shouldTrigger(`file${ext}`, outDir, watchDir)).toBe(true);
    }
  });

  it("returns false for null/undefined/empty filename", () => {
    expect(shouldTrigger(null, outDir, watchDir)).toBe(false);
    expect(shouldTrigger(undefined, outDir, watchDir)).toBe(false);
    expect(shouldTrigger("", outDir, watchDir)).toBe(false);
  });

  it("returns false for files in node_modules", () => {
    expect(shouldTrigger("node_modules/react/index.ts", outDir, watchDir)).toBe(false);
  });

  it("returns false for the status file", () => {
    expect(shouldTrigger(STATUS_FILENAME, outDir, watchDir)).toBe(false);
  });

  it("returns false for non-source extensions", () => {
    for (const f of ["build.sh", "README.md", "photo.png"]) {
      expect(shouldTrigger(f, outDir, watchDir)).toBe(false);
    }
  });

  it("returns false for files inside the output dir (prevents rebuild loops)", () => {
    const parentWatch = "/repo/kits/sample";
    expect(shouldTrigger("generated/index.ts", outDir, parentWatch)).toBe(false);
    expect(shouldTrigger("generated/src/Button.tsx", outDir, parentWatch)).toBe(false);
  });

  it("returns false for files inside the __building__ tmp dir", () => {
    const parentWatch = "/repo/kits/sample";
    expect(shouldTrigger("generated.__building__/index.ts", outDir, parentWatch)).toBe(false);
    expect(shouldTrigger("generated.4242.__building__/index.ts", outDir, parentWatch)).toBe(false);
  });

  it("returns true for a sibling of outDir that is NOT inside it", () => {
    const parentWatch = "/repo/kits/sample";
    expect(shouldTrigger("kit.json", outDir, parentWatch)).toBe(true);
  });
});

// ─── isPortFree ───────────────────────────────────────────────────────────────

describe("isPortFree", () => {
  it("returns true for a port nothing is listening on", async () => {
    // Use a high ephemeral port unlikely to be in use
    expect(await isPortFree(59871)).toBe(true);
  });

  it("returns false when a server is already listening on the port", async () => {
    const server = createServer();
    await new Promise((res) => server.listen(0, "127.0.0.1", res));
    const { port } = server.address();
    try {
      expect(await isPortFree(port)).toBe(false);
    } finally {
      await new Promise((res) => server.close(res));
    }
  });
});

// ─── doctorChecks (structural) ────────────────────────────────────────────────

describe("doctorChecks", () => {
  let root;
  beforeEach(() => { root = tmpDir(); });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  it("returns ok:false and issues array when cfg is null", async () => {
    const { ok, issues } = await doctorChecks(null);
    expect(ok).toBe(false);
    expect(Array.isArray(issues)).toBe(true);
    expect(issues.length).toBeGreaterThan(0);
  });

  it("returns ok:false when source file missing", async () => {
    writeConfig(root, { source: "design/nonexistent.ts", out: "out", preview: "prev" });
    mkdirSync(join(root, "prev"), { recursive: true });
    const cfg = loadConfig(join(root, "design.config.json"), {});
    const { ok, issues } = await doctorChecks(cfg);
    expect(ok).toBe(false);
    expect(issues.some((i) => i.includes("source not found"))).toBe(true);
  });

  it("returns ok:false when preview dir missing", async () => {
    mkdirSync(join(root, "design"), { recursive: true });
    writeFileSync(join(root, "design/foo.ts"), "export default {}");
    writeConfig(root, { source: "design/foo.ts", out: "out", preview: "nonexistent-preview" });
    const cfg = loadConfig(join(root, "design.config.json"), {});
    const { ok, issues } = await doctorChecks(cfg);
    expect(ok).toBe(false);
    expect(issues.some((i) => i.includes("preview dir not found"))).toBe(true);
  });

  it("returns ok:false when out dir is unsafe (equals source dir)", async () => {
    mkdirSync(join(root, "design"), { recursive: true });
    mkdirSync(join(root, "prev"), { recursive: true });
    writeFileSync(join(root, "design/foo.ts"), "export default {}");
    // out equals source dir — would delete source files
    writeConfig(root, { source: "design/foo.ts", out: "design", preview: "prev" });
    const cfg = loadConfig(join(root, "design.config.json"), {});
    const { ok, issues } = await doctorChecks(cfg);
    expect(ok).toBe(false);
    expect(issues.some((i) => i.includes("Unsafe out dir"))).toBe(true);
  });

  it("returns { ok, issues } shape in all cases", async () => {
    const { ok, issues } = await doctorChecks(null);
    expect(typeof ok).toBe("boolean");
    expect(Array.isArray(issues)).toBe(true);
  });
});

// ─── ensurePreviewDeps ────────────────────────────────────────────────────────

describe("ensurePreviewDeps", () => {
  let root;
  beforeEach(() => { root = tmpDir(); });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  /** Create a fake pnpm runner that records calls and returns a given exit code,
   *  optionally writing the expo binary stub so postconditions pass. */
  function fakeRunner({ exitCode = 0, writeExpo = false } = {}) {
    const calls = [];
    async function runner(args, cwd) {
      calls.push({ args: [...args], cwd });
      if (writeExpo) {
        const bin = join(cwd, "node_modules/.bin");
        mkdirSync(bin, { recursive: true });
        writeFileSync(join(bin, "expo"), "#!/usr/bin/env node\n", { mode: 0o755 });
      }
      return exitCode;
    }
    runner.calls = calls;
    return runner;
  }

  it("skips install and returns true when node_modules and expo binary both exist", async () => {
    const bin = join(root, "node_modules/.bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "expo"), "#!/usr/bin/env node\n", { mode: 0o755 });
    const runner = fakeRunner();
    const result = await ensurePreviewDeps(root, runner);
    expect(result).toBe(true);
    expect(runner.calls).toHaveLength(0);
  });

  it("returns false when pnpm exits non-zero", async () => {
    const runner = fakeRunner({ exitCode: 1, writeExpo: false });
    const result = await ensurePreviewDeps(root, runner);
    expect(result).toBe(false);
    expect(runner.calls).toHaveLength(1);
  });

  it("returns false when pnpm exits 0 but expo binary is absent (workspace-scoped install silently skipped local nm)", async () => {
    // runner exits 0 but does NOT create node_modules/.bin/expo
    const runner = fakeRunner({ exitCode: 0, writeExpo: false });
    const result = await ensurePreviewDeps(root, runner);
    expect(result).toBe(false);
    expect(runner.calls).toHaveLength(1);
  });

  it("passes --ignore-workspace when previewDir has its own pnpm-lock.yaml (standalone)", async () => {
    writeFileSync(join(root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    const runner = fakeRunner({ exitCode: 0, writeExpo: true });
    await ensurePreviewDeps(root, runner);
    expect(runner.calls[0].args).toContain("--ignore-workspace");
  });

  it("does NOT pass --ignore-workspace when previewDir has no pnpm-lock.yaml (workspace preview)", async () => {
    // no pnpm-lock.yaml in root — workspace preview path
    const runner = fakeRunner({ exitCode: 0, writeExpo: true });
    await ensurePreviewDeps(root, runner);
    expect(runner.calls[0].args).not.toContain("--ignore-workspace");
  });

  it.each(["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"])("preserves workspace resolution for %s even with a local lockfile", async (group) => {
    writeFileSync(join(root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    writeFileSync(join(root, "package.json"), JSON.stringify({ [group]: { "test-kit": "workspace:*" } }));
    const runner = fakeRunner({ writeExpo: true });
    expect(await ensurePreviewDeps(root, runner)).toBe(true);
    expect(runner.calls[0].args).not.toContain("--ignore-workspace");
  });

  it("does not isolate a preview that is itself a workspace root", async () => {
    writeFileSync(join(root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    writeFileSync(join(root, "pnpm-workspace.yaml"), "packages: [packages/*]\n");
    const runner = fakeRunner({ writeExpo: true });
    expect(await ensurePreviewDeps(root, runner)).toBe(true);
    expect(runner.calls[0].args).not.toContain("--ignore-workspace");
  });

  it.each(["not JSON", "null", "[]"])("rejects invalid preview package metadata %s before installation", async (content) => {
    writeFileSync(join(root, "package.json"), content);
    const runner = fakeRunner();
    expect(await ensurePreviewDeps(root, runner)).toBe(false);
    expect(runner.calls).toHaveLength(0);
  });

  it("triggers reinstall when node_modules dir exists but expo binary is missing (incomplete install)", async () => {
    // Create node_modules dir WITHOUT the expo binary
    mkdirSync(join(root, "node_modules"), { recursive: true });
    const runner = fakeRunner({ exitCode: 0, writeExpo: true });
    const result = await ensurePreviewDeps(root, runner);
    expect(runner.calls).toHaveLength(1); // reinstall was triggered
    expect(result).toBe(true);
  });

  it("passes --frozen-lockfile in all install paths", async () => {
    // standalone path
    writeFileSync(join(root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    const r1 = fakeRunner({ exitCode: 0, writeExpo: true });
    await ensurePreviewDeps(root, r1);
    expect(r1.calls[0].args).toContain("--frozen-lockfile");

    // workspace path
    const root2 = tmpDir();
    try {
      const r2 = fakeRunner({ exitCode: 0, writeExpo: true });
      await ensurePreviewDeps(root2, r2);
      expect(r2.calls[0].args).toContain("--frozen-lockfile");
    } finally {
      rmSync(root2, { recursive: true, force: true });
    }
  });

  it("passes previewDir as cwd to the runner", async () => {
    const runner = fakeRunner({ exitCode: 0, writeExpo: true });
    await ensurePreviewDeps(root, runner);
    expect(runner.calls[0].cwd).toBe(root);
  });

  it("returns true on success (expo binary present after install)", async () => {
    const runner = fakeRunner({ exitCode: 0, writeExpo: true });
    const result = await ensurePreviewDeps(root, runner);
    expect(result).toBe(true);
  });
});

describe("self mode", () => {
  const root = "/repo";
  const cfg = selfConfig(root);

  it("points at files that exist in this repo", () => {
    const real = selfConfig();
    for (const path of [real.source, real.preview, ...real.also.map((t) => t.source), ...real.generatorDirs]) {
      expect(existsSync(path), path).toBe(true);
    }
    expect(validateOutDir(real)).toBeNull();
  });

  it("rebuilds for its own sources and the generator, and nothing else", () => {
    const kind = (dir, file) => changeKind(cfg, `${root}/${dir}`, file);
    expect(kind("design", "tool.json")).toBe("design");
    expect(kind("design", "system.json")).toBe("design");
    expect(kind("design", "send-message.ts")).toBeNull();
    expect(kind("design", "tool-dist/src/index.ts")).toBeNull();
    expect(kind("design", "dist/resolved.json")).toBeNull();
    expect(kind("packages/compiler/src", "index.ts")).toBe("generator");
    expect(kind("packages/compiler/src", "index.test.ts")).toBeNull();
  });

  it("keeps the normal loop's behaviour for a configured design", () => {
    const design = { source: "/repo/design/a.ts", out: "/repo/out" };
    expect(changeKind(design, "/repo/design", "shared/part.ts")).toBe("design");
  });

  it("builds every target and names the one that failed", async () => {
    const dir = mkdtempSync(join(process.env.JCODE_SCRATCH_DIR ?? tmpdir(), "self-"));
    try {
      const cli = join(dir, "cli.mjs");
      writeFileSync(cli, `import{mkdirSync,writeFileSync}from"node:fs";const[,,,src,,out]=process.argv;if(src.includes("bad")){console.error("nope");process.exit(1)}mkdirSync(out,{recursive:true});writeFileSync(out+"/x",src);`);
      const run = (second) => buildAll({ source: "/a.json", out: join(dir, "a"), preview: dir, kitPath: null, also: [{ source: second, out: join(dir, "b") }] }, cli);
      expect((await run("/b.json")).ok).toBe(true);
      expect(readFileSync(join(dir, "b/x"), "utf8")).toBe("/b.json");
      const failed = await run("/bad.json");
      expect(failed).toMatchObject({ ok: false, error: "bad.json: nope" });
      expect(readFileSync(join(dir, "b/x"), "utf8")).toBe("/b.json");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
