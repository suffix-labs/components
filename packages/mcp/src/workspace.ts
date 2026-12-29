/** Workspace access: config, path rails, source loading and safe writes. */
import { fork, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { loadKitForSource } from "@components/cli/src/loadKit.js";
import type { GeneratedFile } from "@components/compiler";
import { kitManifestSchema, type KitManifest } from "@components/kit";
import { validateDesignSystem, type ValidationResult } from "@components/validator";
import type { WorkerJob, WorkerReply } from "./worker.js";

const WORKER = fileURLToPath(new URL("./worker.js", import.meta.url));
const WORKER_TIMEOUT_MS = 120_000;
const SOURCE_FILE = /\.(json|m?ts|m?js)$/;

export type Config = { source: string; out: string; preview: string };
export type Loaded = { file: string; source: unknown; kit: KitManifest | undefined };

const inside = (parent: string, child: string) => child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);

/** Resolve symlinks through the nearest existing ancestor, so a link cannot smuggle a write out of the workspace. */
function real(path: string): string {
  if (existsSync(path)) return realpathSync(path);
  const parent = dirname(path);
  return parent === path ? path : join(real(parent), basename(path));
}

export class Workspace {
  readonly root: string;

  constructor(root: string) {
    this.root = realpathSync(resolve(root));
  }

  rel(path: string): string {
    return relative(this.root, path) || ".";
  }

  /** An absolute path that is guaranteed to be inside the workspace. */
  path(input: string): string {
    const abs = real(resolve(this.root, input));
    if (!inside(this.root, abs)) throw new Error(`'${input}' is outside the workspace ${this.root}.`);
    return abs;
  }

  /** Read on every call: the config may change while the server runs. */
  config(): Config | undefined {
    const file = join(this.root, "design.config.json");
    if (!existsSync(file)) return undefined;
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<Config>;
    if (!raw.source || !raw.out || !raw.preview) throw new Error("design.config.json must have source, out and preview fields.");
    return { source: resolve(this.root, raw.source), out: resolve(this.root, raw.out), preview: resolve(this.root, raw.preview) };
  }

  sourceFile(input?: string): string {
    const file = input ? this.path(input) : (this.config()?.source ?? join(this.root, "design/system.json"));
    if (!existsSync(file)) throw new Error(`No design source at ${this.rel(file)}. Create one with init_design.`);
    return file;
  }

  /** Source files an agent may write: design/ and the configured source's directory, never generated output. */
  editableFile(input: string): string {
    const file = this.path(input);
    const config = this.config();
    const dirs = [join(this.root, "design"), ...(config && dirname(config.source) !== this.root ? [dirname(config.source)] : [])];
    if (!SOURCE_FILE.test(file) || file.includes(`${sep}node_modules${sep}`) || !dirs.some((d) => inside(d, file))) {
      throw new Error(`'${input}' is not an editable design source. Use a .json/.ts/.js file under ${dirs.map((d) => this.rel(d)).join(" or ")}.`);
    }
    for (let dir = dirname(file); inside(this.root, dir) && dir !== this.root; dir = dirname(dir)) {
      if (existsSync(join(dir, "resolved.json")) || dir === config?.out) {
        throw new Error(`'${input}' is generated output and is overwritten on build. Edit the design source instead.`);
      }
    }
    if (basename(dirname(file)) === "releases") throw new Error(`'${input}' is a release record. Use release_design, never edit it by hand.`);
    return file;
  }

  async load(input?: string): Promise<Loaded> {
    const file = this.sourceFile(input);
    let source: unknown;
    if (file.endsWith(".json")) {
      try {
        source = JSON.parse(readFileSync(file, "utf8"));
      } catch (error) {
        throw new Error(`${this.rel(file)} is not valid JSON: ${(error as Error).message}`);
      }
    } else {
      source = await runWorker({ kind: "source", file });
    }
    return { file, source, kit: loadKitForSource(source, file) };
  }

  async validate(input?: string): Promise<Loaded & { result: ValidationResult }> {
    const loaded = await this.load(input);
    return { ...loaded, result: validateDesignSystem(loaded.source, loaded.kit) };
  }

  manifest(input: string): KitManifest {
    return kitManifestSchema.parse(JSON.parse(readFileSync(this.path(input), "utf8")));
  }

  /** Replace a generated package. Refuses any directory that a previous build did not create. */
  writePackage(outInput: string, files: GeneratedFile[], source: unknown): string {
    const out = this.path(outInput);
    if (out === this.root) throw new Error("out cannot be the workspace root.");
    if (existsSync(out)) {
      if (!statSync(out).isDirectory()) throw new Error(`out '${outInput}' is a file.`);
      if (readdirSync(out).length > 0 && !existsSync(join(out, "resolved.json"))) {
        throw new Error(`out '${outInput}' has files that were not generated by a build (no resolved.json). Building would delete them. Choose a new directory.`);
      }
    }
    const staging = `${out}.${process.pid}.__building__`;
    try {
      for (const file of [...files, { path: "resolved.json", contents: `${JSON.stringify(source, null, 2)}\n` }]) {
        const target = join(staging, file.path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, file.contents);
      }
      rmSync(out, { recursive: true, force: true });
      renameSync(staging, out);
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
    return out;
  }

  /** Run the designer launcher once and capture its output without touching our stdout. */
  designer(args: string[]): Promise<{ ok: boolean; output: string }> {
    return new Promise((done) => {
      const child = spawn(process.execPath, [join(this.root, "scripts/designer.mjs"), ...args], {
        cwd: this.root,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let output = "";
      child.stdout.on("data", (d) => (output += d));
      child.stderr.on("data", (d) => (output += d));
      child.on("error", (e) => done({ ok: false, output: e.message }));
      child.on("close", (code) => done({ ok: code === 0, output: stripAnsi(output).trim() }));
    });
  }
}

export const stripAnsi = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "");

export function runWorker(job: WorkerJob): Promise<unknown> {
  return new Promise((done, fail) => {
    const child = fork(WORKER, [], { stdio: ["ignore", "pipe", "pipe", "ipc"], timeout: WORKER_TIMEOUT_MS });
    let stderr = "";
    let settled = false;
    child.stdout!.resume();
    child.stderr!.on("data", (d) => (stderr += d));
    child.on("message", (reply: WorkerReply) => {
      settled = true;
      if (reply.ok) done(reply.value);
      else fail(new Error(reply.error));
    });
    child.on("error", fail);
    child.on("close", (code, signal) => {
      if (!settled) fail(new Error(`Loading failed (${signal ?? `exit ${code}`}). ${stderr.trim()}`));
    });
    child.send(job);
  });
}
