/**
 * One-shot child process for work the long-lived server must not do itself:
 * importing TS/JS sources (Node caches modules, so edits would go unseen) and
 * extracting kits (seconds of synchronous compiler work).
 */
import { pathToFileURL } from "node:url";
import { extractKit, type ExtractKitOptions } from "@components/kit/src/extract.js";
import { generateScreens, helpers, validateScreens, type ScreenSpecFile } from "@components/screens";

export type WorkerJob =
  | { kind: "source"; file: string }
  | { kind: "screens"; file: string }
  | { kind: "kit"; options: ExtractKitOptions };

export type WorkerReply = { ok: true; value: unknown } | { ok: false; error: string };

async function run(job: WorkerJob): Promise<unknown> {
  if (job.kind === "kit") return extractKit(job.options);
  const mod = (await import(pathToFileURL(job.file).href)) as { default?: unknown };
  if (job.kind === "source") {
    if (mod.default === undefined) throw new Error(`${job.file} must default-export the design system object.`);
    return JSON.parse(JSON.stringify(mod.default));
  }
  if (typeof mod.default !== "function") throw new Error(`${job.file} must default-export (h) => ScreenSpecFile.`);
  const spec = (mod.default as (h: typeof helpers) => ScreenSpecFile)(helpers);
  const issues = validateScreens(spec);
  if (issues.length > 0) return { issues };
  const label = job.file.split("/").slice(-2).join("/");
  return { issues, screens: spec.screens.length, code: generateScreens(spec, label) };
}

process.once("message", (job: WorkerJob) => {
  const reply = (r: WorkerReply) => process.send!(r, () => process.exit(0));
  run(job).then(
    (value) => reply({ ok: true, value }),
    (error: unknown) => reply({ ok: false, error: error instanceof Error ? error.message : String(error) }),
  );
});
