/**
 * Design versions. A generated package is an API: this records what the last
 * release promised an app, compares the current design to it, and works out
 * the next version.
 *
 * Snapshots live next to the source: design/x.ts -> design/releases/x.json,
 * with a changelog in design/releases/x.md.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import ts from "typescript";

import { generateDesignSystemPackage } from "@components/compiler";
import type { KitManifest } from "@components/kit";
import type { DesignSystem } from "@components/schema";

export type Level = "none" | "fix" | "feature" | "breaking";
export type Change = { level: Exclude<Level, "none">; path: string; message: string };

type Names = Record<string, string>;
/** Everything an app can depend on. Values are type text, compared as strings. */
export type Contract = {
  packageName: string;
  kitPackage: string | null;
  tokens: Names;
  components: Record<string, { archetype: string; options: string[]; props: Names }>;
  screens: Record<string, { model: Names; actions: Names; states: string[] }>;
  /** Exported signatures of generated flow modules. */
  flows: Names;
  /** Hash of the generated files, so a change with no contract effect still shows. */
  output: string;
};
export type Snapshot = { schemaVersion: 1; source: string; version: string; contract: Contract };

const ORDER: Level[] = ["none", "fix", "feature", "breaking"];

// ---------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------

function flowSignatures(files: { path: string; contents: string }[]): Names {
  const out: Names = {};
  for (const file of files) {
    if (!file.path.startsWith("src/flows/")) continue;
    const source = ts.createSourceFile(file.path, file.contents, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const text = (node: ts.Node | undefined) => node?.getText(source).replace(/\s+/g, " ") ?? "";
    for (const node of source.statements) {
      if (!ts.canHaveModifiers(node) || !ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
      if (ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) out[node.name.text] = text(node);
      else if (ts.isFunctionDeclaration(node) && node.name) {
        out[node.name.text] = `(${node.parameters.map((p) => text(p)).join(", ")}) => ${text(node.type)}`;
      } else if (ts.isVariableStatement(node)) {
        for (const d of node.declarationList.declarations) out[text(d.name)] = `const ${text(d.type)}`;
      }
    }
  }
  return out;
}

export function contractOf(design: DesignSystem, kit?: KitManifest): Contract {
  // A fixed version keeps the version number itself out of the output hash.
  const files = generateDesignSystemPackage(
    { ...design, metadata: { ...design.metadata, version: "0.0.0" } },
    kit ? { kitManifest: kit } : {},
  );
  const hash = createHash("sha256");
  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : 1))) hash.update(`${file.path}\0${file.contents}\0`);
  const manifest = JSON.parse(files.find((f) => f.path === "package.json")!.contents) as { name: string };

  const tokens: Names = {};
  for (const group of ["colors", "spacing", "radius", "typography"] as const) {
    for (const token of design[group]) tokens[`${group}.${token.name}`] = "token";
  }
  const components: Contract["components"] = {};
  for (const c of design.components) {
    const options =
      c.archetype === "text" ? Object.keys(c.roles)
      : c.archetype === "button" || c.archetype === "surface" ? Object.keys(c.variants)
      : [];
    components[c.name] = { archetype: c.archetype, options, props: c.archetype === "custom" ? { ...c.props } : {} };
  }
  const screens: Contract["screens"] = {};
  for (const [name, spec] of Object.entries(design.screens ?? {})) {
    const model: Names = {};
    for (const [field, type] of Object.entries(spec.model)) {
      if (typeof type === "string") model[field] = type;
      else {
        model[field] = "list";
        for (const [row, rowType] of Object.entries(type.list)) model[`${field}[].${row}`] = rowType;
      }
    }
    const actions: Names = {};
    for (const [action, value] of Object.entries(spec.actions)) actions[action] = value === null ? "no value" : value;
    screens[name] = { model, actions, states: Object.keys(spec.states) };
  }
  return {
    packageName: manifest.name,
    kitPackage: design.screens && kit ? kit.packageName : null,
    tokens, components, screens,
    flows: flowSignatures(files),
    output: hash.digest("hex"),
  };
}

// ---------------------------------------------------------------------------
// Diff
// ---------------------------------------------------------------------------

export function diffContracts(before: Contract, after: Contract): Change[] {
  const changes: Change[] = [];
  const add = (level: Change["level"], path: string, message: string) => changes.push({ level, path, message });
  const names = (path: string, noun: string, a: Names, b: Names, added: Change["level"]) => {
    for (const key of Object.keys(a)) {
      if (!Object.hasOwn(b, key)) add("breaking", `${path}.${key}`, `${noun} removed`);
      else if (a[key] !== b[key]) {
        const short = `${a[key]} -> ${b[key]}`;
        add("breaking", `${path}.${key}`, short.length > 100 ? `${noun} signature changed` : `${noun} changed: ${short}`);
      }
    }
    for (const key of Object.keys(b)) if (!Object.hasOwn(a, key)) add(added, `${path}.${key}`, `${noun} added`);
  };
  const asNames = (list: string[]): Names => Object.fromEntries(list.map((k) => [k, ""]));

  if (before.packageName !== after.packageName) add("breaking", "packageName", `renamed: ${before.packageName} -> ${after.packageName}`);
  if (before.kitPackage !== after.kitPackage) add("breaking", "kit", `component kit changed: ${before.kitPackage ?? "none"} -> ${after.kitPackage ?? "none"}`);
  names("tokens", "token", before.tokens, after.tokens, "feature");

  names("components", "component",
    Object.fromEntries(Object.entries(before.components).map(([k, v]) => [k, v.archetype])),
    Object.fromEntries(Object.entries(after.components).map(([k, v]) => [k, v.archetype])), "feature");
  for (const [name, a] of Object.entries(before.components)) {
    const b = after.components[name];
    if (!b || a.archetype !== b.archetype) continue;
    names(`components.${name}`, "variant", asNames(a.options), asNames(b.options), "feature");
    names(`components.${name}.props`, "prop", a.props, b.props, "breaking");
  }

  names("screens", "screen", asNames(Object.keys(before.screens)), asNames(Object.keys(after.screens)), "feature");
  for (const [name, a] of Object.entries(before.screens)) {
    const b = after.screens[name];
    if (!b) continue;
    // The app must pass every field and callback, so an added one breaks it too.
    names(`screens.${name}.model`, "data field", a.model, b.model, "breaking");
    names(`screens.${name}.actions`, "callback", a.actions, b.actions, "breaking");
    names(`screens.${name}.states`, "state", asNames(a.states), asNames(b.states), "feature");
  }
  names("flows", "flow export", before.flows, after.flows, "feature");

  if (changes.length === 0 && before.output !== after.output) add("fix", "output", "looks, wording or example data changed; nothing an app must change");
  return changes.sort((x, y) => ORDER.indexOf(y.level) - ORDER.indexOf(x.level));
}

export const levelOf = (changes: Change[]): Level => changes[0]?.level ?? "none";

// ---------------------------------------------------------------------------
// Versions
// ---------------------------------------------------------------------------

function parse(version: string): [number, number, number] {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!m) throw new Error(`Version '${version}' must look like 1.2.3.`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** Before 1.0.0 a breaking change raises the middle number, which is how npm's ^0.x ranges work. */
export function nextVersion(version: string, level: Level): string {
  const [major, minor, patch] = parse(version);
  if (level === "none") return version;
  if (major === 0) return level === "breaking" ? `0.${minor + 1}.0` : `0.${minor}.${patch + 1}`;
  if (level === "breaking") return `${major + 1}.0.0`;
  return level === "feature" ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
}

export function compareVersions(a: string, b: string): number {
  const [x, y] = [parse(a), parse(b)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** Sets metadata.version in the source text without touching anything else. */
export function setVersion(source: string, from: string, to: string): string {
  if (from === to) return source;
  const pattern = new RegExp(`(\\bversion["']?\\s*:\\s*)(["'])${from.replaceAll(".", "\\.")}\\2`, "g");
  if ([...source.matchAll(pattern)].length !== 1) {
    throw new Error(`Could not find one 'version: "${from}"' in the source. Set metadata.version to "${to}" yourself and run ds release again.`);
  }
  return source.replace(pattern, `$1$2${to}$2`);
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

export const releasePaths = (sourcePath: string) => {
  const base = join(dirname(sourcePath), "releases", basename(sourcePath, extname(sourcePath)));
  return { snapshot: `${base}.json`, changelog: `${base}.md` };
};

export type Status = {
  source: string;
  released: string | null;
  current: string;
  level: Level;
  /** Lowest version this design may be released as. */
  next: string;
  versionOk: boolean;
  changes: Change[];
};

export function statusOf(design: DesignSystem, kit: KitManifest | undefined, sourcePath: string): Status {
  const current = design.metadata.version;
  parse(current);
  const { snapshot } = releasePaths(sourcePath);
  const source = basename(sourcePath);
  if (!existsSync(snapshot)) return { source, released: null, current, level: "none", next: current, versionOk: true, changes: [] };
  const last = JSON.parse(readFileSync(snapshot, "utf8")) as Snapshot;
  if (last.schemaVersion !== 1) throw new Error(`${snapshot} was written by a newer ds.`);
  const changes = diffContracts(last.contract, contractOf(design, kit));
  const level = levelOf(changes);
  const next = nextVersion(last.version, level);
  return { source, released: last.version, current, level, next, versionOk: compareVersions(current, next) >= 0, changes };
}

export function formatStatus(s: Status): string {
  if (s.released === null) return `${s.source}: never released. 'ds release' will record it as ${s.current}.\n`;
  if (s.level === "none" && s.current === s.released) return `${s.source}: no changes since ${s.released}.\n`;
  const lines = [`${s.source}: ${s.level === "none" ? "no design changes" : s.level} since ${s.released}`];
  for (const c of s.changes) lines.push(`  ${c.level.padEnd(8)}  ${c.path}: ${c.message}`);
  lines.push(s.versionOk ? `Version ${s.current} is enough.` : `Version is ${s.current}, needs ${s.next} or higher. Run 'ds release'.`);
  return `${lines.join("\n")}\n`;
}

export function release(design: DesignSystem, kit: KitManifest | undefined, sourcePath: string): { version: string; status: Status } {
  const status = statusOf(design, kit, sourcePath);
  const { snapshot, changelog } = releasePaths(sourcePath);
  const version = status.versionOk ? status.current : status.next;
  if (status.released === version) return { version, status };

  const source = setVersion(readFileSync(sourcePath, "utf8"), status.current, version);
  const record: Snapshot = { schemaVersion: 1, source: basename(sourcePath), version, contract: contractOf(design, kit) };
  const entry = [
    `## ${version}`, "",
    ...(status.released === null ? ["First release."] : status.changes.map((c) => `- ${c.level}: \`${c.path}\` ${c.message}`)), "",
  ].join("\n");
  const title = `# ${design.metadata.name} releases\n\n`;
  const older = existsSync(changelog) ? readFileSync(changelog, "utf8").replace(/^# .*\n\n/, "") : "";

  writeFileSync(sourcePath, source);
  mkdirSync(dirname(snapshot), { recursive: true });
  writeFileSync(snapshot, `${JSON.stringify(record, null, 2)}\n`);
  writeFileSync(changelog, `${title}${entry}${older ? `\n${older}` : ""}`);
  return { version, status };
}
