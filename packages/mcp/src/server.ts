#!/usr/bin/env node
/**
 * MCP server (stdio) for the components design workspace.
 * Stdout carries the protocol only. Never console.log here.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { generateDesignSystemPackage } from "@components/compiler";
import { checkCopy, fixMessages, flattenMessages, type CopyRules } from "@components/copy";
import type { KitManifest, KitProp } from "@components/kit";
import { designSystemSchema, starterDesignSystem, type DesignSystem } from "@components/schema";
import { release, releasePaths, statusOf } from "@components/cli/src/release.js";
import type { ValidationResult } from "@components/validator";
import { z } from "zod";
import { Preview, targets, type Target } from "./preview.js";
import { guideAbout, guideTopics, jsonSchema, readGuide, schemaNames } from "./reference.js";
import { runWorker, Workspace } from "./workspace.js";

const ws = new Workspace(process.env.COMPONENTS_WORKSPACE ?? process.cwd());
const previews = { design: new Preview(ws, "design"), self: new Preview(ws, "self") };
const preview = previews.design;

const server = new McpServer(
  { name: "components", version: "0.0.0" },
  {
    instructions: `Design React Native screens and design systems as validated source, then generate code from it.
Loop: get_workspace, then get_design and list_components/get_component to learn what exists, edit_design (or your own file tools) to change the source, check_design until ok, build_design, then list_scenarios for review links. When a design that apps use has changed, diff_design shows the version it needs.
To improve this tool's own UI, read the self-dev guide and pass target "self" to the preview tools.
Rules: edit the design source, never generated output. Use only components, props and values the kit reports. Every screen state needs a scenario. Fix validation issues at the path they name. Call get_guide before authoring a kind of thing for the first time.`,
  },
);

type Output = { content: { type: "text"; text: string }[]; isError?: boolean };
const reply = (value: unknown, isError = false): Output => ({
  content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 1) }],
  ...(isError ? { isError } : {}),
});

const READ = { readOnlyHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const REPLACE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

const sourceArg = z.string().optional().describe("Design source path, relative to the workspace. Defaults to the source in design.config.json.");

function summary(ds: DesignSystem) {
  return {
    name: ds.metadata.name,
    version: ds.metadata.version,
    tokens: { colors: ds.colors.length, spacing: ds.spacing.length, radius: ds.radius.length, typography: ds.typography.length },
    components: ds.components.map((c) => `${c.name} (${c.archetype})`),
    flows: ds.flows.map((f) => ({ name: f.name, screens: Object.keys(f.screens) })),
    screens: Object.entries(ds.screens ?? {}).map(([name, s]) => ({ name, states: Object.keys(s.states), scenarios: Object.keys(s.scenarios) })),
    copyKeys: Object.keys(ds.copy ?? {}).length,
  };
}

const verdict = (file: string, result: ValidationResult) =>
  result.ok
    ? { ok: true, source: ws.rel(file), summary: summary(result.designSystem) }
    : { ok: false, source: ws.rel(file), issues: result.issues };

function propType({ prop }: KitProp): string {
  switch (prop.kind) {
    case "enum": return prop.values.map((v) => JSON.stringify(v)).join(" | ");
    case "callback": return prop.params;
    case "other": return prop.typeText;
    default: return prop.kind;
  }
}

async function kitFor(source?: string, manifest?: string): Promise<KitManifest | undefined> {
  return manifest ? ws.manifest(manifest) : (await ws.load(source)).kit;
}

// ── Orientation ─────────────────────────────────────────────────────────────

server.registerTool("get_workspace", {
  description: "Start here. Shows the configured source, output, kit, what the design contains, whether it is valid, and preview status.",
  annotations: READ,
}, async () => {
  const config = ws.config();
  const status = await preview.status();
  let design: unknown;
  try {
    const { file, result, kit } = await ws.validate();
    design = { ...verdict(file, result), ...(kit ? { kit: { package: kit.packageName, components: kit.components.length } } : {}) };
  } catch (error) {
    design = { ok: false, error: (error as Error).message };
  }
  return reply({
    root: ws.root,
    config: config ? { source: ws.rel(config.source), out: ws.rel(config.out), preview: ws.rel(config.preview) } : null,
    design,
    preview: { running: status.running, url: status.url },
  });
});

server.registerTool("get_guide", {
  description: `Read an authoring guide. Topics: ${guideTopics.map((t) => `${t} (${guideAbout(t)})`).join("; ")}.`,
  inputSchema: { topic: z.enum(guideTopics) },
  annotations: READ,
}, async ({ topic }) => reply(readGuide(ws.root, topic)));

server.registerTool("get_schema", {
  description: "Get the exact JSON Schema for one part of the source model. Prefer a narrow part over designSystem, which is large.",
  inputSchema: { name: z.enum(schemaNames) },
  annotations: READ,
}, async ({ name }) => reply(jsonSchema(name)));

// ── Design source ───────────────────────────────────────────────────────────

server.registerTool("get_design", {
  description: "Read the resolved design as data. Without a path it returns an outline. With a path it returns that part, e.g. [\"screens\",\"MessageCompose\",\"states\",\"ready\"], [\"copy\"] or [\"colors\"]. Set raw to read the source file text, which edit_design matches against.",
  inputSchema: {
    source: sourceArg,
    path: z.array(z.union([z.string(), z.number()])).optional().describe("Keys and array indexes from the design root."),
    raw: z.boolean().optional().describe("Return the source file text instead."),
  },
  annotations: READ,
}, async ({ source, path, raw }) => {
  if (raw) return reply(readFileSync(ws.sourceFile(source), "utf8"));
  const loaded = await ws.load(source);
  if (!path?.length) {
    const parsed = designSystemSchema.safeParse(loaded.source);
    return parsed.success
      ? reply({ source: ws.rel(loaded.file), ...summary(parsed.data) })
      : reply("The source does not match the model yet. Run check_design for the issues, or pass raw to read it.", true);
  }
  let node: unknown = loaded.source;
  for (const [i, key] of path.entries()) {
    if (typeof node !== "object" || node === null || !Object.hasOwn(node, key)) {
      const keys = typeof node === "object" && node !== null ? Object.keys(node).join(", ") : "none (not an object)";
      return reply(`Nothing at ${JSON.stringify(path.slice(0, i + 1))}. Available keys: ${keys}.`, true);
    }
    node = (node as Record<string | number, unknown>)[key];
  }
  return reply(node);
});

server.registerTool("init_design", {
  description: "Create a new design source under design/. Writes a valid starter design system unless contents is given. Never overwrites a file.",
  inputSchema: {
    path: z.string().describe("New file, e.g. design/acme.json or design/acme.ts."),
    contents: z.string().optional().describe("Full file text. A .ts source default-exports the design object."),
  },
  annotations: WRITE,
}, async ({ path, contents }) => {
  const file = ws.editableFile(path);
  if (existsSync(file)) return reply(`${ws.rel(file)} already exists. Use edit_design to change it.`, true);
  const starter = JSON.stringify(starterDesignSystem(), null, 2);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, contents ?? (file.endsWith(".json") ? `${starter}\n` : `export default ${starter};\n`));
  return reply(verdict(file, (await ws.validate(path)).result));
});

server.registerTool("edit_design", {
  description: "Edit the design source with exact text replacements, then validate it. All edits apply or none do. The file is saved even if validation then reports issues, so fix those next. A running preview rebuilds by itself.",
  inputSchema: {
    source: sourceArg,
    file: z.string().optional().describe("Edit this file instead when the source imports it, e.g. a flow fragment. Validation still runs on source."),
    edits: z.array(z.object({
      oldText: z.string().min(1).describe("Exact text that occurs once in the file."),
      newText: z.string(),
    })).min(1),
  },
  annotations: { ...WRITE, destructiveHint: true },
}, async ({ source, file, edits }) => {
  const target = ws.editableFile(file ?? ws.sourceFile(source));
  let text = readFileSync(target, "utf8");
  for (const [i, { oldText, newText }] of edits.entries()) {
    const count = text.split(oldText).length - 1;
    if (count !== 1) return reply(`edits[${i}].oldText occurs ${count} times in ${ws.rel(target)}, expected 1. Nothing was changed.`, true);
    text = text.replace(oldText, () => newText);
  }
  writeFileSync(target, text);
  try {
    const { file: checked, result } = await ws.validate(source);
    return reply({ edited: ws.rel(target), ...verdict(checked, result) });
  } catch (error) {
    return reply({ edited: ws.rel(target), ok: false, error: (error as Error).message });
  }
});

server.registerTool("check_design", {
  description: "Validate the design source against the model, its cross-references, the kit's real prop contracts and the copy rules. Each issue has a path and the allowed values.",
  inputSchema: { source: sourceArg },
  annotations: READ,
}, async ({ source }) => {
  const { file, result } = await ws.validate(source);
  return reply(verdict(file, result));
});

server.registerTool("build_design", {
  description: "Validate, then generate the React Native package. With no arguments it builds the configured source for the preview. On failure the last good output is kept.",
  inputSchema: {
    source: sourceArg,
    out: z.string().optional().describe("Output directory. Required when source is given. Replaces a previous build there."),
  },
  annotations: REPLACE,
}, async ({ source, out }) => {
  if (!source && !out && ws.config()) {
    const { file, result } = await ws.validate();
    if (!result.ok) return reply(verdict(file, result), true);
    const built = await ws.designer(["--build"]);
    return built.ok ? reply({ ok: true, out: ws.rel(ws.config()!.out) }) : reply(built.output, true);
  }
  if (!out) return reply("Pass out, e.g. design/dist.", true);
  const { file, source: data, kit, result } = await ws.validate(source);
  if (!result.ok) return reply(verdict(file, result), true);
  const files = generateDesignSystemPackage(data, kit ? { kitManifest: kit } : {});
  const written = ws.writePackage(out, files, data);
  return reply({ ok: true, out: ws.rel(written), files: files.map((f) => f.path) });
});

server.registerTool("list_scenarios", {
  description: "List every kit screen scenario with its state, sample model data and direct preview link.",
  inputSchema: { source: sourceArg, screen: z.string().optional() },
  annotations: READ,
}, async ({ source, screen }) => {
  const { file, result } = await ws.validate(source);
  if (!result.ok) return reply(verdict(file, result), true);
  const screens = result.designSystem.screens ?? {};
  if (screen && !Object.hasOwn(screens, screen)) return reply(`No screen '${screen}'. Screens: ${Object.keys(screens).join(", ") || "none"}.`, true);
  const status = await preview.status();
  // The preview serves only the configured source.
  const linked = file === ws.sourceFile();
  return reply({
    previewRunning: status.running,
    ...(linked ? {} : { note: "Links are omitted because the preview serves only the source in design.config.json." }),
    scenarios: Object.entries(screens).filter(([name]) => !screen || name === screen).flatMap(([name, spec]) =>
      Object.entries(spec.scenarios).map(([scenario, s]) => ({
        screen: name, scenario, ...s, ...(linked ? { url: `${status.url}/${name}/${encodeURIComponent(scenario)}` } : {}),
      }))),
  });
});

// ── Releases ────────────────────────────────────────────────────────────────

server.registerTool("diff_design", {
  description: "Compare a design with its last release. Each change is a fix, feature or breaking, and next is the lowest version allowed. released is null when it was never released.",
  inputSchema: { source: sourceArg },
  annotations: READ,
}, async ({ source }) => {
  const { file, kit, result } = await ws.validate(source);
  return result.ok ? reply(statusOf(result.designSystem, kit, file)) : reply(verdict(file, result), true);
});

server.registerTool("release_design", {
  description: "Record a release: raises metadata.version in the source if needed and writes the snapshot and changelog in the releases folder beside it. Only when the user asked for a release. Read the releases guide and run diff_design first. It does not publish or commit.",
  inputSchema: { source: z.string().describe("Design source path, relative to the workspace.") },
  annotations: WRITE,
}, async ({ source }) => {
  ws.editableFile(source);
  const { file, kit, result } = await ws.validate(source);
  if (!result.ok) return reply(verdict(file, result), true);
  const { version, status } = release(result.designSystem, kit, file);
  const paths = releasePaths(file);
  return reply({
    released: status.released !== version,
    version,
    previous: status.released,
    changes: status.changes,
    ...(status.released !== version ? { commit: [file, paths.snapshot, paths.changelog].map((p) => ws.rel(p)) } : {}),
  });
});

// ── Kit ─────────────────────────────────────────────────────────────────────

const manifestArg = z.string().optional().describe("Kit manifest path. Defaults to the kit the source declares.");

server.registerTool("list_components", {
  description: "Find components available to the design: the app's kit when the source declares one, otherwise the components the design defines.",
  inputSchema: { query: z.string().optional().describe("Filter by name or description."), source: sourceArg, manifest: manifestArg },
  annotations: READ,
}, async ({ query, source, manifest }) => {
  const matches = (...texts: (string | undefined)[]) => !query || texts.some((t) => t?.toLowerCase().includes(query.toLowerCase()));
  const kit = await kitFor(source, manifest);
  if (kit) {
    return reply({
      kit: kit.packageName,
      components: kit.components.filter((c) => matches(c.name, c.jsDoc)).map((c) => ({
        name: c.name,
        ...(c.jsDoc ? { about: c.jsDoc.split("\n")[0] } : {}),
        required: c.props.filter((p) => p.required).map((p) => p.name),
      })),
    });
  }
  const { file, result } = await ws.validate(source);
  if (!result.ok) return reply(verdict(file, result), true);
  return reply({ components: result.designSystem.components.filter((c) => matches(c.name, c.archetype)).map((c) => ({ name: c.name, archetype: c.archetype })) });
});

server.registerTool("get_component", {
  description: "Get the full contract of one or more components: every prop, whether it is required and its allowed values.",
  inputSchema: { names: z.array(z.string()).min(1).max(20), source: sourceArg, manifest: manifestArg },
  annotations: READ,
}, async ({ names, source, manifest }) => {
  const kit = await kitFor(source, manifest);
  let known: { name: string }[];
  if (kit) {
    known = kit.components.map((c) => ({
      name: c.name,
      import: c.importSpecifier,
      ...(c.jsDoc ? { about: c.jsDoc } : {}),
      props: Object.fromEntries(c.props.map((p) => [p.required ? p.name : `${p.name}?`, propType(p)])),
    }));
  } else {
    const { file, result } = await ws.validate(source);
    if (!result.ok) return reply(verdict(file, result), true);
    known = result.designSystem.components;
  }
  const missing = names.filter((n) => !known.some((c) => c.name === n));
  if (missing.length) {
    const near = known.map((c) => c.name).filter((n) => missing.some((m) => n.toLowerCase().includes(m.toLowerCase()) || m.toLowerCase().includes(n.toLowerCase())));
    return reply(`Not found: ${missing.join(", ")}.${near.length ? ` Similar: ${near.join(", ")}.` : ""} Use list_components to search.`, true);
  }
  return reply(names.map((n) => known.find((c) => c.name === n)));
});

server.registerTool("extract_kit", {
  description: "Extract a kit manifest from a TypeScript component library so designs can use its real components. The library may live outside the workspace. Can take several seconds.",
  inputSchema: {
    entry: z.string().describe("The library's entry .ts/.tsx file, absolute or relative to the workspace."),
    out: z.string().describe("Manifest file to write, e.g. design/my-kit.json."),
    tsconfig: z.string().optional().describe("Defaults to the nearest tsconfig.json."),
    includeInherited: z.boolean().optional().describe("Keep props inherited from React Native base types."),
  },
  annotations: REPLACE,
}, async ({ entry, out, tsconfig, includeInherited }) => {
  const target = ws.path(out);
  if (!target.endsWith(".json")) return reply("out must be a .json file.", true);
  // Only ever replace an earlier manifest, not some other JSON file.
  if (existsSync(target)) {
    try {
      ws.manifest(out);
    } catch {
      return reply(`${ws.rel(target)} exists and is not a kit manifest. Choose another path.`, true);
    }
  }
  const kit = (await runWorker({
    kind: "kit",
    options: {
      entryFile: resolve(ws.root, entry),
      includeInherited: includeInherited ?? false,
      ...(tsconfig ? { tsConfigPath: resolve(ws.root, tsconfig) } : {}),
    },
  })) as KitManifest;
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(kit, null, 2)}\n`);
  return reply({
    package: kit.packageName,
    out: ws.rel(target),
    components: kit.components.map((c) => c.name),
    unclassifiedProps: kit.components.flatMap((c) => c.props).filter((p) => p.prop.kind === "other").length,
  });
});

// ── Copy ────────────────────────────────────────────────────────────────────

server.registerTool("check_copy", {
  description: "Check user-facing text against the design's copy rules and suggest fixes. Pass messages to test wording before using it, or files to check locale JSON. With fix, corrected messages are returned and files are rewritten.",
  inputSchema: {
    messages: z.record(z.string(), z.string()).optional().describe("Key to text."),
    files: z.array(z.string()).optional().describe("Locale JSON files in the workspace."),
    source: sourceArg,
    rules: designSystemSchema.shape.copyRules.describe("Overrides the source's copyRules."),
    fix: z.boolean().optional().describe("Apply mechanical fixes. Other findings still need a rewrite."),
  },
  annotations: { ...WRITE, destructiveHint: true },
}, async ({ messages, files, source, rules, fix }) => {
  if (!messages && !files?.length) return reply("Pass messages or files.", true);
  const active = (rules ?? ((await ws.load(source)).source as { copyRules?: CopyRules }).copyRules ?? {}) as CopyRules;
  if (Object.keys(active).length === 0) return reply("The source declares no copyRules. Pass rules, or add copyRules to the source.", true);
  const inputs: { file?: string; tree: unknown }[] = [
    ...(messages ? [{ tree: messages as unknown }] : []),
    ...(files ?? []).map((f) => {
      const file = ws.path(f);
      if (!file.endsWith(".json")) throw new Error(`${f} is not a JSON file.`);
      return { file, tree: JSON.parse(readFileSync(file, "utf8")) as unknown };
    }),
  ];
  const results = inputs.map(({ file, tree }) => ({ file, before: tree, tree: fix ? fixMessages(tree, active) : tree }));
  for (const { file, before, tree } of results) {
    if (file && JSON.stringify(before) !== JSON.stringify(tree)) writeFileSync(file, `${JSON.stringify(tree, null, 2)}\n`);
  }
  const findings = results.flatMap(({ file, tree }) => checkCopy(flattenMessages(tree, "", file && ws.rel(file)), active));
  return reply({ ok: findings.length === 0, findings, ...(fix && messages ? { messages: results[0]!.tree } : {}) });
});

// ── Host screens ────────────────────────────────────────────────────────────

server.registerTool("generate_screens", {
  description: "Generate one TSX file from a standalone screen spec module (default export: (h) => spec). For screens inside a design source use build_design instead.",
  inputSchema: { spec: z.string(), out: z.string().describe("Output .tsx file. Replaced if it exists.") },
  annotations: REPLACE,
}, async ({ spec, out }) => {
  const target = ws.path(out);
  if (!target.endsWith(".tsx")) return reply("out must be a .tsx file.", true);
  const result = (await runWorker({ kind: "screens", file: ws.path(spec) })) as { issues: unknown[]; screens?: number; code?: string };
  if (result.code === undefined) return reply({ ok: false, issues: result.issues }, true);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, result.code);
  return reply({ ok: true, screens: result.screens, out: ws.rel(target) });
});

// ── Preview ─────────────────────────────────────────────────────────────────

server.registerTool("run_doctor", {
  description: "Check that this machine can build and preview: Node, pnpm, config, kit path and preview dependencies.",
  annotations: READ,
}, async () => {
  const { ok, output } = await ws.designer(["--check"]);
  return reply(output, !ok);
});

const portArg = z.number().int().min(1).max(65535).optional().describe(`Defaults to ${targets.design.port} for design and ${targets.self.port} for self.`);
const targetArg = z.enum(["design", "self"]).default("design").describe("design previews the configured design. self previews the workbench, this tool's own UI, built from design/tool.json.");

/** Direct links to the workbench's screens, for reviewing a change to the tool itself. */
async function withScreens(target: Target, status: Awaited<ReturnType<Preview["status"]>>) {
  if (target !== "self" || !status.running) return status;
  const { source } = await ws.load("design/tool.json");
  const flow = (source as DesignSystem).flows.find((f) => f.name === "Workbench");
  return { ...status, screens: Object.keys(flow?.screens ?? {}).map((s) => `${status.url}/${s}`), note: "Add ?inspect=tool to inspect the tool's own components instead of the starter system." };
}

server.registerTool("start_preview", {
  description: "Start the live browser preview, which rebuilds when the source changes. Reuses one already on the port. If it reports starting, poll preview_status. It stops when this server exits.",
  inputSchema: { target: targetArg, port: portArg },
  annotations: { ...WRITE, idempotentHint: true },
}, async ({ target, port }) => reply(await withScreens(target, await previews[target].start(port))));

server.registerTool("preview_status", {
  description: "Report whether the preview is up, its address, the last build result and recent log lines.",
  inputSchema: { target: targetArg, port: portArg },
  annotations: READ,
}, async ({ target, port }) => reply(await withScreens(target, await previews[target].status(port))));

server.registerTool("stop_preview", {
  description: "Stop the preview this server started. A preview started elsewhere is left alone.",
  inputSchema: { target: targetArg },
  annotations: { ...WRITE, idempotentHint: true },
}, async ({ target }) => reply((await previews[target].stop()) ? "Preview stopped." : "This server has no running preview."));

for (const topic of guideTopics) {
  server.registerResource(`guide-${topic}`, `components://guide/${topic}`, { description: guideAbout(topic), mimeType: "text/markdown" },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: readGuide(ws.root, topic) }] }));
}

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  await Promise.all(Object.values(previews).map((p) => p.stop()));
  process.exit(0);
}
process.stdin.on("end", shutdown);
process.stdin.on("close", shutdown);
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await server.connect(new StdioServerTransport());
