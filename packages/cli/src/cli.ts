#!/usr/bin/env node
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { generateDesignSystemPackage } from "@components/compiler";
import { extractKit } from "@components/kit/src/extract.js";
import { starterDesignSystem } from "@components/schema";
import { generateScreens, helpers, validateScreens, type ScreenSpecFile } from "@components/screens";
import { validateDesignSystem } from "@components/validator";
import { flattenMessages, checkCopy, fixCopy, formatFindings, type CopyRules } from "@components/copy";
import { loadKitForSource } from "./loadKit.js";
import { formatStatus, release, releasePaths, statusOf, type Snapshot } from "./release.js";
import type { KitManifest } from "@components/kit";

const DEFAULT_SOURCE = "design/system.json";
const DEFAULT_OUT = "design/dist";

const HELP = `ds - design-system package generator (React Native + @expo/ui)

Usage:
  ds init  [source]              Write a starter design-system source document.
  ds check [source]              Validate the source document.
  ds build [source] [--out dir]  Validate, then generate the package.
  ds diff  [source] [--check] [--json]
                                 What changed since the last release, and the
                                 version it needs. No source: every design with
                                 a release in design/releases. --check fails
                                 when a version is too low.
  ds release <source>            Set the version and record the release.
  ds screens <spec> --out file   Generate host-design-system screens from a
                                 screen spec module (default export: (h) => spec).
  ds copy check <files...>       Check locale JSON files against copy rules.
                                 Options:
                                   --rules <path>  rules JSON (or the source JSON)
                                   --fix           write corrected files in-place
  ds kit extract <entry.ts> --out <kit.json>
                                 Extract a React component manifest from a
                                 TypeScript design-system package entry.
                                 Options:
                                   --tsconfig <path>   tsconfig.json (auto-detected)
                                   --include-inherited  Keep RN base props

Defaults:
  source  ${DEFAULT_SOURCE}
  --out   ${DEFAULT_OUT}

The source is either plain JSON or a TypeScript/JavaScript module whose
default export is the design system (flows authored as code with any
helpers you like). Either way the resolved object is validated against the
same model; 'ds build' also writes it to <out>/resolved.json for diffing.

Kit screens: when the source has a 'kit' path and 'screens', ds check/build
automatically load the kit manifest and validate/compile the screens.
`;

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: "string" },
      tsconfig: { type: "string" },
      "include-inherited": { type: "boolean" },
      rules: { type: "string" },
      fix: { type: "boolean" },
      check: { type: "boolean" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });

  const [command, subOrSource, ...rest] = positionals;

  if (values.help === true || command === undefined || command === "help") {
    process.stdout.write(HELP);
    return command === undefined && values.help !== true ? 1 : 0;
  }

  // Handle subcommands: "kit extract ...", "copy check ..."
  if (command === "copy") {
    if (subOrSource === "check") {
      return copyCheck(rest, values.rules, values.fix ?? false);
    }
    process.stderr.write(`Unknown copy subcommand '${subOrSource ?? ""}'.\n\n${HELP}`);
    return 1;
  }

  // Handle subcommands: "kit extract ..."
  if (command === "kit") {
    const sub = subOrSource;
    if (sub === "extract") {
      const entryArg = rest[0];
      if (!entryArg) {
        process.stderr.write("ds kit extract needs <entry.ts>.\n");
        return 1;
      }
      if (!values.out) {
        process.stderr.write("ds kit extract needs --out <kit.json>.\n");
        return 1;
      }
      return kitExtract(
        resolve(entryArg),
        resolve(values.out),
        values.tsconfig ? resolve(values.tsconfig) : undefined,
        values["include-inherited"] ?? false,
      );
    }
    process.stderr.write(`Unknown kit subcommand '${sub ?? ""}'.\n\n${HELP}`);
    return 1;
  }

  if (command === "diff") return diff(subOrSource, values.check ?? false, values.json ?? false);

  if (command === "release") {
    if (!subOrSource) {
      process.stderr.write("ds release needs <source>.\n");
      return 1;
    }
    return releaseDesign(resolve(subOrSource));
  }

  const sourcePath = resolve(subOrSource ?? DEFAULT_SOURCE);

  switch (command) {
    case "init":
      return init(sourcePath);
    case "check": {
      const source = await readSource(sourcePath);
      const kit = await loadKitForSource(source, sourcePath);
      return check(source, kit);
    }
    case "build": {
      const source = await readSource(sourcePath);
      const kit = await loadKitForSource(source, sourcePath);
      return build(source, resolve(values.out ?? DEFAULT_OUT), kit);
    }
    case "screens":
      if (values.out === undefined) {
        process.stderr.write("ds screens needs --out <file>.\n");
        return 1;
      }
      return screens(sourcePath, resolve(values.out));
    default:
      process.stderr.write(`Unknown command '${command}'.\n\n${HELP}`);
      return 1;
  }
}

async function loadValid(sourcePath: string) {
  const source = await readSource(sourcePath);
  const kit = await loadKitForSource(source, sourcePath);
  const result = validateDesignSystem(source, kit);
  if (!result.ok) {
    throw new Error(`${sourcePath} is invalid. Run 'ds check' on it first.\n${result.issues.map((i) => `  ${i.path}: ${i.message}`).join("\n")}`);
  }
  return { design: result.designSystem, kit };
}

async function diff(source: string | undefined, checkOnly: boolean, json: boolean): Promise<number> {
  const dir = resolve("design/releases");
  const paths = source
    ? [resolve(source)]
    : existsSync(dir)
      ? readdirSync(dir).filter((f) => f.endsWith(".json")).sort()
          .map((f) => resolve("design", (JSON.parse(readFileSync(join(dir, f), "utf8")) as Snapshot).source))
      : [];
  const statuses = [];
  for (const path of paths) {
    const { design, kit } = await loadValid(path);
    statuses.push(statusOf(design, kit, path));
  }
  if (json) process.stdout.write(`${JSON.stringify(statuses, null, 2)}\n`);
  else if (statuses.length === 0) process.stdout.write("No released designs yet.\n");
  else process.stdout.write(statuses.map(formatStatus).join("\n"));
  return checkOnly && statuses.some((s) => !s.versionOk) ? 1 : 0;
}

async function releaseDesign(sourcePath: string): Promise<number> {
  const { design, kit } = await loadValid(sourcePath);
  const { version, status } = release(design, kit, sourcePath);
  if (status.released === version) {
    process.stdout.write(`${status.source}: nothing to release, still ${version}.\n`);
    return 0;
  }
  for (const c of status.changes) process.stdout.write(`  ${c.level.padEnd(8)}  ${c.path}: ${c.message}\n`);
  process.stdout.write(`Released ${design.metadata.name} ${version}${status.released ? ` (was ${status.released})` : ""}\n`);
  process.stdout.write(`Commit ${sourcePath} and ${releasePaths(sourcePath).snapshot.replace(/json$/, "{json,md}")}\n`);
  return 0;
}

function init(sourcePath: string): number {
  if (existsSync(sourcePath)) {
    process.stderr.write(`Refusing to overwrite existing ${sourcePath}\n`);
    return 1;
  }

  mkdirSync(dirname(sourcePath), { recursive: true });
  writeFileSync(sourcePath, `${JSON.stringify(starterDesignSystem(), null, 2)}\n`);
  process.stdout.write(`Wrote starter design system to ${sourcePath}\n`);
  process.stdout.write(`Next: edit it, then run 'ds check' and 'ds build'.\n`);
  return 0;
}

async function readSource(sourcePath: string): Promise<unknown> {
  if (!existsSync(sourcePath)) {
    throw new Error(
      `No design-system source at ${sourcePath}. Run 'ds init' to create one.`,
    );
  }

  if (/\.(m?ts|m?js)$/.test(sourcePath)) {
    const mod = (await import(pathToFileURL(sourcePath).href)) as { default?: unknown };
    if (mod.default === undefined) {
      throw new Error(`${sourcePath} must default-export the design system object.`);
    }
    // Round-trip through JSON so the model is plain data (no functions, no
    // undefined), exactly what a JSON source would produce.
    return JSON.parse(JSON.stringify(mod.default));
  }

  const raw = readFileSync(sourcePath, "utf8");

  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `${sourcePath} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function screens(specPath: string, outFile: string): Promise<number> {
  const mod = (await import(pathToFileURL(specPath).href)) as { default?: (h: typeof helpers) => ScreenSpecFile };
  if (typeof mod.default !== "function") {
    process.stderr.write(`${specPath} must default-export (h) => ScreenSpecFile.\n`);
    return 1;
  }
  const spec = mod.default(helpers);
  const issues = validateScreens(spec);
  if (issues.length > 0) {
    process.stderr.write(`Invalid screen spec (${issues.length} issue(s)):\n`);
    for (const issue of issues) process.stderr.write(`  ${issue.path}: ${issue.message}\n`);
    return 1;
  }
  const rel = specPath.split("/").slice(-2).join("/");
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, generateScreens(spec, rel));
  process.stdout.write(`Generated ${spec.screens.length} screen(s) in ${outFile}\n`);
  return 0;
}

function check(source: unknown, kit?: KitManifest): number {
  const result = validateDesignSystem(source, kit);

  if (!result.ok) {
    process.stderr.write(`Invalid design system (${result.issues.length} issue(s)):\n`);
    for (const issue of result.issues) {
      process.stderr.write(`  ${issue.path}: ${issue.message}\n`);
    }
    return 1;
  }

  const ds = result.designSystem;
  const screenCount = ds.screens ? Object.keys(ds.screens).length : 0;
  process.stdout.write(
    `OK: ${ds.metadata.name} v${ds.metadata.version} ` +
      `(${ds.colors.length} colors, ${ds.spacing.length} spacing, ` +
      `${ds.radius.length} radius, ${ds.typography.length} typography, ` +
      `${ds.components.length} components, ${ds.flows.length} flows` +
      (screenCount > 0 ? `, ${screenCount} screens` : "") +
      `)\n`,
  );
  return 0;
}

function build(source: unknown, outDir: string, kit?: KitManifest): number {
  const result = validateDesignSystem(source, kit);

  if (!result.ok) {
    process.stderr.write(`Invalid design system (${result.issues.length} issue(s)):\n`);
    for (const issue of result.issues) {
      process.stderr.write(`  ${issue.path}: ${issue.message}\n`);
    }
    process.stderr.write(`Fix the issues, verify with 'ds check', then rebuild.\n`);
    return 1;
  }

  const files = generateDesignSystemPackage(source, kit ? { kitManifest: kit } : {});

  rmSync(outDir, { recursive: true, force: true });
  for (const file of files) {
    const target = join(outDir, file.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.contents);
    process.stdout.write(`  ${join(outDir, file.path)}\n`);
  }
  writeFileSync(join(outDir, "resolved.json"), `${JSON.stringify(source, null, 2)}\n`);

  process.stdout.write(`Generated ${files.length} files (+ resolved.json) in ${outDir}\n`);
  return 0;
}

function kitExtract(
  entryFile: string,
  outFile: string,
  tsConfigPath: string | undefined,
  includeInherited: boolean,
): number {
  const t0 = Date.now();
  const opts = tsConfigPath !== undefined
    ? { entryFile, tsConfigPath, includeInherited }
    : { entryFile, includeInherited };
  const manifest = extractKit(opts);
  const elapsed = Date.now() - t0;

  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, `${JSON.stringify(manifest, null, 2)}\n`);

  const otherProps = manifest.components.flatMap((c) =>
    c.props.filter((p) => p.prop.kind === "other"),
  );
  const otherCount = otherProps.length;

  process.stdout.write(
    `Extracted ${manifest.components.length} component(s) from ${manifest.packageName}\n` +
      `  props with kind=other: ${otherCount}\n` +
      `  time: ${elapsed}ms\n` +
      `  output: ${outFile}\n`,
  );

  if (otherCount > 0) {
    // Show top 10 "other" type texts
    const freq = new Map<string, number>();
    for (const p of otherProps) {
      if (p.prop.kind === "other") {
        freq.set(p.prop.typeText, (freq.get(p.prop.typeText) ?? 0) + 1);
      }
    }
    const top10 = [...freq.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10);
    process.stdout.write("  Top 'other' types:\n");
    for (const [text, count] of top10) {
      process.stdout.write(`    ${count}x  ${text}\n`);
    }
  }

  return 0;
}

/** ds copy check <files...> [--rules path] [--fix] */
function copyCheck(files: string[], rulesPath: string | undefined, fix: boolean): number {
  if (files.length === 0) {
    process.stderr.write("ds copy check needs at least one locale JSON file.\n");
    return 1;
  }

  let rules: CopyRules = {};
  if (rulesPath) {
    if (!existsSync(rulesPath)) {
      process.stderr.write(`Rules file not found: ${rulesPath}\n`);
      return 1;
    }
    try {
      const raw = JSON.parse(readFileSync(rulesPath, "utf8")) as Record<string, unknown>;
      // If it looks like a design system source, extract copyRules
      rules = (typeof raw.copyRules === "object" && raw.copyRules !== null
        ? raw.copyRules
        : raw) as CopyRules;
    } catch (err) {
      process.stderr.write(`Could not parse rules: ${err instanceof Error ? err.message : String(err)}\n`);
      return 1;
    }
  }

  let totalFindings = 0;
  for (const filePath of files) {
    const absPath = resolve(filePath);
    if (!existsSync(absPath)) {
      process.stderr.write(`File not found: ${absPath}\n`);
      return 1;
    }
    let tree: unknown;
    try {
      tree = JSON.parse(readFileSync(absPath, "utf8"));
    } catch (err) {
      process.stderr.write(`Could not parse ${absPath}: ${err instanceof Error ? err.message : String(err)}\n`);
      return 1;
    }

    const entries = flattenMessages(tree, "", absPath);
    if (fix) {
      const fixed = fixCopy(entries, rules);
      // Write back the fixed tree
      let out = tree as Record<string, unknown>;
      for (const e of fixed) {
        // Reconstruct nested path
        const parts = e.key.split(".").filter(Boolean);
        let node: Record<string, unknown> = out;
        for (let i = 0; i < parts.length - 1; i++) {
          node = node[parts[i]!] as Record<string, unknown>;
        }
        node[parts[parts.length - 1]!] = e.text;
      }
      writeFileSync(absPath, `${JSON.stringify(out, null, 2)}\n`);
      process.stdout.write(`Fixed ${absPath}\n`);
    } else {
      const findings = checkCopy(entries, rules);
      if (findings.length > 0) {
        process.stdout.write(`${absPath}:\n${formatFindings(findings)}\n`);
        totalFindings += findings.length;
      }
    }
  }

  if (!fix && totalFindings > 0) {
    process.stderr.write(`${totalFindings} finding(s) total. Use --fix to apply mechanical fixes.\n`);
    return 1;
  }

  if (!fix) process.stdout.write(`Copy: no findings.\n`);
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  },
);
