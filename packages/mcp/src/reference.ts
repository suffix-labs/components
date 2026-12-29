/** Authoring reference served to agents: guides from the repo docs, JSON Schema from the Zod model. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  colorTokenSchema, componentDefinitionSchema, designSystemSchema, flowElementSchema, flowSchema, flowScreenSchema,
  kitScreenElementSchema, kitScreenSpecSchema, scaleTokenSchema, typographyTokenSchema,
} from "@components/schema";
import { z } from "zod";

/** `section` is a heading; its text runs to the next heading of the same or higher level. */
const guides = {
  designer: { file: "docs/DESIGNER.md", about: "Designer workflow, agent rules, preview limits, handoff, onboarding a new kit" },
  "source-model": { file: "AGENTS.md", section: "### Source model cheatsheet", about: "Tokens, component archetypes and flows" },
  "kit-screens": { file: "docs/KIT-SCREENS.md", about: "Screens built from an app's real component kit: model, actions, states, scenarios" },
  kits: { file: "AGENTS.md", section: "## Kits", about: "Kit manifests and extraction" },
  "preview-adapter": { file: "AGENTS.md", section: "## Preview app", about: "Preview architecture and adding a kit adapter" },
  releases: { file: ".agents/skills/release-design/SKILL.md", about: "Versioning and releasing a changed design" },
  "app-update": { file: ".agents/skills/update-design-package/SKILL.md", about: "Moving an app to a newer design package" },
  "self-dev": { file: "docs/SELF-DEV.md", about: "Improving this tool's own UI with the tool" },
} as const satisfies Record<string, { file: string; section?: string; about: string }>;

export type GuideTopic = keyof typeof guides;
export const guideTopics = Object.keys(guides) as [GuideTopic, ...GuideTopic[]];
export const guideAbout = (topic: GuideTopic) => guides[topic].about;

export function readGuide(root: string, topic: GuideTopic): string {
  const guide: { file: string; section?: string } = guides[topic];
  const text = readFileSync(join(root, guide.file), "utf8");
  if (!guide.section) return text;
  const lines = text.split("\n");
  const start = lines.indexOf(guide.section);
  if (start < 0) throw new Error(`${guide.file} no longer has the section '${guide.section}'.`);
  const level = guide.section.indexOf(" ");
  let fenced = false;
  const end = lines.findIndex((line, i) => {
    if (i <= start) return false;
    if (line.startsWith("```")) fenced = !fenced;
    const heading = /^(#+) /.exec(line);
    return !fenced && heading !== null && heading[1]!.length <= level;
  });
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}

const schemas: Record<string, z.ZodType> = {
  designSystem: designSystemSchema,
  color: colorTokenSchema,
  scale: scaleTokenSchema,
  typography: typographyTokenSchema,
  copyRules: designSystemSchema.shape.copyRules,
  flow: flowSchema,
  flowScreen: flowScreenSchema,
  flowElement: flowElementSchema,
  kitScreen: kitScreenSpecSchema,
  kitScreenElement: kitScreenElementSchema,
  ...Object.fromEntries(componentDefinitionSchema.options.map((o) => [`component.${o.shape.archetype.value}`, o])),
};
export const schemaNames = Object.keys(schemas) as [string, ...string[]];
export const jsonSchema = (name: string) => z.toJSONSchema(schemas[name]!, { io: "input", unrepresentable: "any" });
