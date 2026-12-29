/** Drives the built server over stdio with a real MCP client. */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const REPO = resolve(import.meta.dirname, "../../..");
const SERVER = resolve(import.meta.dirname, "../dist/server.js");
let root: string;
let client: Client;
let repoClient: Client;

async function connect(workspace: string) {
  const c = new Client({ name: "test", version: "0" });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER], env: { ...(process.env as Record<string, string>), COMPONENTS_WORKSPACE: workspace } }));
  return c;
}
async function call(name: string, args: Record<string, unknown> = {}, c = client) {
  const r = (await c.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  const text = r.content[0]!.text;
  let data: any;
  try { data = JSON.parse(text); } catch { data = undefined; }
  return { text, data, isError: r.isError === true };
}

beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(process.env.JCODE_SCRATCH_DIR ?? tmpdir(), "mcp-")));
  mkdirSync(join(root, "design"));
  mkdirSync(join(root, "examples/basic-kit"), { recursive: true });
  cpSync(join(REPO, "design/send-message.ts"), join(root, "design/send.ts"));
  cpSync(join(REPO, "examples/basic-kit/kit.json"), join(root, "examples/basic-kit/kit.json"));
  writeFileSync(join(root, "design.config.json"), JSON.stringify({ source: "design/send.ts", out: "generated", preview: "examples" }));
  client = await connect(root);
  repoClient = await connect(REPO);
});
afterAll(async () => {
  await client?.close();
  await repoClient?.close();
  rmSync(root, { recursive: true, force: true });
});

describe("orientation", () => {
  it("summarises the workspace", async () => {
    const { data } = await call("get_workspace");
    expect(data.design.ok).toBe(true);
    expect(data.design.kit.components).toBeGreaterThan(2);
    expect(data.design.summary.screens.map((s: { name: string }) => s.name)).toEqual(["MessageCompose"]);
  });
  it("serves every guide, as a tool and as a resource", async () => {
    const { resources } = await repoClient.listResources();
    expect(resources).toHaveLength(8);
    for (const { uri } of resources) {
      const topic = uri.split("/").pop()!;
      const { text, isError } = await call("get_guide", { topic }, repoClient);
      expect(isError).toBe(false);
      expect(text.length).toBeGreaterThan(300);
      expect((await repoClient.readResource({ uri })).contents[0]).toMatchObject({ text });
    }
  });
  it("serves every schema", async () => {
    const tool = (await client.listTools()).tools.find((t) => t.name === "get_schema")!;
    const names = (tool.inputSchema.properties as any).name.enum as string[];
    expect(names).toContain("component.button");
    for (const name of names) expect((await call("get_schema", { name })).isError, name).toBe(false);
  });
});

describe("kit lookup", () => {
  it("searches and returns contracts", async () => {
    expect((await call("list_components", { query: "textfield" })).data.components[0].name).toBe("TextField");
    const { data } = await call("get_component", { names: ["Button"] });
    expect(data[0].props.label).toBe("string");
  });
  it("suggests names for a near miss", async () => {
    const r = await call("get_component", { names: ["Text"] });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("TextField");
  });
  it("extracts a manifest, and will not overwrite other JSON", async () => {
    const entry = join(REPO, "packages/kit/test-fixtures/basic/src/index.ts");
    const { data } = await call("extract_kit", { entry, out: "design/kit.json" });
    expect(data.components.length).toBeGreaterThan(0);
    expect((await call("list_components", { manifest: "design/kit.json" })).data.components).toHaveLength(data.components.length);
    expect((await call("extract_kit", { entry, out: "design.config.json" })).isError).toBe(true);
  });
});

describe("editing loop", () => {
  it("sees each edit to a TypeScript source, reports issues, and recovers", async () => {
    const broken = await call("edit_design", { edits: [{ oldText: "disabled: {", newText: "disabledd: {" }] });
    expect(broken.data.ok).toBe(false);
    expect(broken.data.issues[0].path).toContain("MessageCompose");
    expect((await call("build_design", { source: "design/send.ts", out: "out" })).isError).toBe(true);
    const fixed = await call("edit_design", { edits: [{ oldText: "disabledd:", newText: "disabled:" }] });
    expect(fixed.data.ok).toBe(true);
  });
  it("applies all edits or none", async () => {
    const before = readFileSync(join(root, "design/send.ts"), "utf8");
    const r = await call("edit_design", { edits: [{ oldText: '"Try again"', newText: '"Retry"' }, { oldText: "absent text", newText: "" }] });
    expect(r.isError).toBe(true);
    expect(readFileSync(join(root, "design/send.ts"), "utf8")).toBe(before);
  });
  it("reads by path and lists the keys on a miss", async () => {
    expect((await call("get_design", { path: ["copy", "message.retry"] })).text).toBe("Try again");
    expect((await call("get_design", { path: ["screens", "Nope"] })).text).toContain("MessageCompose");
  });
  it("creates, builds and rebuilds a starter system", async () => {
    expect((await call("init_design", { path: "design/new.json" })).data.ok).toBe(true);
    expect((await call("init_design", { path: "design/new.json" })).isError).toBe(true);
    for (let i = 0; i < 2; i++) {
      const { data } = await call("build_design", { source: "design/new.json", out: "design/new-out" });
      expect(data.ok).toBe(true);
      expect(existsSync(join(root, "design/new-out/resolved.json"))).toBe(true);
    }
  });
  it("links every scenario of the configured source", async () => {
    const { data } = await call("list_scenarios", { screen: "MessageCompose" });
    expect(data.scenarios).toHaveLength(4);
    expect(data.scenarios[0].url).toMatch(/\/MessageCompose\/empty$/);
  });
});

describe("releases", () => {
  it("records a first release, then grades a breaking change and raises the version", async () => {
    const source = "design/send.ts";
    expect((await call("diff_design")).data.released).toBeNull();
    const first = await call("release_design", { source });
    expect(first.data).toMatchObject({ released: true, version: "0.1.0", previous: null });
    expect((await call("release_design", { source })).data.released).toBe(false);
    const file = join(root, source);
    writeFileSync(file, readFileSync(file, "utf8").replace("BACK: null", "CLOSE: null").replaceAll('"BACK"', '"CLOSE"'));
    expect((await call("diff_design")).data).toMatchObject({ level: "breaking", next: "0.2.0", versionOk: false });
    expect((await call("release_design", { source })).data).toMatchObject({ released: true, version: "0.2.0", previous: "0.1.0" });
    expect(readFileSync(file, "utf8")).toContain('version: "0.2.0"');
  });
});

describe("path rails", () => {
  it("refuses to build over anything a build did not create", async () => {
    for (const out of [".", "design", "examples", ".."]) {
      expect((await call("build_design", { source: "design/send.ts", out })).isError, out).toBe(true);
    }
    expect(existsSync(join(root, "design/send.ts"))).toBe(true);
  });
  it("refuses edits outside design sources, including through symlinks", async () => {
    symlinkSync(tmpdir(), join(root, "design/link"));
    for (const path of ["../x.json", "x.json", "design/x.sh", "design/link/x.json", "design/new-out/x.json", "design/releases/x.json"]) {
      expect((await call("init_design", { path })).isError, path).toBe(true);
    }
  });
});

describe("copy", () => {
  const messages = { title: "Don't wait" };
  it("checks with the source's rules and fixes", async () => {
    expect((await call("check_copy", { messages })).data.findings[0].rule).toBe("curlyApostrophes");
    const { data } = await call("check_copy", { messages, fix: true });
    expect(data).toMatchObject({ ok: true, messages: { title: "Don\u2019t wait" } });
  });
  it("only rewrites files when asked", async () => {
    const file = join(root, "en.json");
    writeFileSync(file, JSON.stringify({ "a.b": "don't" }));
    await call("check_copy", { files: ["en.json"] });
    expect(readFileSync(file, "utf8")).toContain("don't");
    await call("check_copy", { files: ["en.json"], fix: true });
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ "a.b": "don\u2019t" });
  });
});

it("generates standalone host screens", async () => {
  writeFileSync(join(root, "design/bad.ts"), "export default 1;");
  expect((await call("generate_screens", { spec: "design/bad.ts", out: "s.tsx" })).text).toContain("default-export");
});

it("reports no preview on an unused port, and stop is harmless", async () => {
  expect((await call("preview_status", { port: 1 })).data).toMatchObject({ running: false, starting: false });
  expect((await call("stop_preview")).isError).toBe(false);
});

it("tells the design preview and the workbench apart on a port", async () => {
  const server = createServer((_, res) => res.end(JSON.stringify({ state: "ok", target: "self", ts: 1 })));
  await new Promise<void>((r) => server.listen(0, "localhost", r));
  const { port } = server.address() as { port: number };
  try {
    const self = await call("preview_status", { target: "self", port }, repoClient);
    expect(self.data.running).toBe(true);
    expect(self.data.screens).toContain(`http://localhost:${port}/tokens`);
    expect((await call("preview_status", { port })).data).toMatchObject({ running: false, otherTarget: "self" });
    expect((await call("start_preview", { port })).text).toContain("'self' preview");
  } finally {
    server.close();
  }
});
