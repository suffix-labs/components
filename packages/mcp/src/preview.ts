/**
 * Lifecycle of one preview target, plus status of a preview started elsewhere.
 * "design" is the configured design. "self" is the workbench, the tool's own UI.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { stripAnsi, type Workspace } from "./workspace.js";

export const targets = { design: { port: 8081, args: [] }, self: { port: 8082, args: ["--self"] } } as const;
export type Target = keyof typeof targets;
const LOG_LIMIT = 8_000;
/** Below the common 60 s MCP request timeout. */
const START_WAIT_MS = 45_000;

export class Preview {
  private child: ChildProcess | undefined;
  private port: number;
  private log = "";

  constructor(private readonly ws: Workspace, private readonly target: Target) {
    this.port = targets[target].port;
  }

  async start(port: number = targets[this.target].port) {
    if (this.child) return this.status(port);
    const existing = await this.status(port);
    if (existing.running) return existing;
    if (existing.otherTarget) throw new Error(`Port ${port} is serving the '${existing.otherTarget}' preview. Pass another port.`);
    this.port = port;
    this.log = "";
    const child = spawn(process.execPath, [join(this.ws.root, "scripts/designer.mjs"), ...targets[this.target].args, "--port", String(port)], {
      cwd: this.ws.root,
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.child = child;
    const append = (d: Buffer) => (this.log = (this.log + stripAnsi(d.toString())).slice(-LOG_LIMIT));
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    child.on("error", (e) => append(Buffer.from(e.message)));
    child.on("close", () => {
      if (this.child === child) this.child = undefined;
    });
    const deadline = Date.now() + START_WAIT_MS;
    while (Date.now() < deadline && this.child === child) {
      const status = await this.status(port);
      if (status.running) return status;
      await new Promise((r) => setTimeout(r, 500));
    }
    if (this.child !== child) throw new Error(`Preview stopped during startup.\n${this.log.trim()}`);
    return this.status(port);
  }

  async status(requested?: number) {
    const port = this.child ? this.port : (requested ?? this.port);
    const url = `http://localhost:${port}`;
    let build: unknown;
    let running = false;
    let otherTarget: string | undefined;
    try {
      const response = await fetch(`${url}/design-status.json`, { signal: AbortSignal.timeout(2_000) });
      // Require the status contract, so an unrelated server on the port is not mistaken for a preview.
      build = await response.json();
      const status = build as { state?: unknown; target?: string } | null;
      running = typeof status?.state === "string";
      if (running && status?.target && status.target !== this.target) {
        running = false;
        otherTarget = status.target;
      }
    } catch {
      build = undefined;
    }
    return {
      running,
      starting: !running && this.child !== undefined,
      startedByThisServer: this.child !== undefined,
      url,
      ...(otherTarget ? { otherTarget } : {}),
      ...(running ? { build } : {}),
      ...(this.log ? { log: this.log.trim().split("\n").slice(-20) } : {}),
    };
  }

  async stop(): Promise<boolean> {
    const child = this.child;
    if (!child) return false;
    const closed = new Promise((r) => child.once("close", r));
    child.kill("SIGTERM");
    await Promise.race([closed, new Promise((r) => setTimeout(r, 5_000))]);
    return true;
  }
}
