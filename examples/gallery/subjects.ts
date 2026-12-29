/**
 * What the workbench can inspect: the starter system, or its own design.
 * Everything shown is read from the last build, so it cannot go stale.
 */
import type { ComponentType } from "react";
import * as starter from "@starter/design-system";
import starterDoc from "@starter/design-system/resolved.json";
import * as workbench from "@workbench/design-system";
import workbenchDoc from "@workbench/design-system/resolved.json";

type Doc = {
  metadata: { name: string; version: string };
  colors: { name: string; light: string; dark?: string }[];
  spacing: { name: string; value: number }[];
  radius: { name: string; value: number }[];
  typography: { name: string; fontSize: number; fontWeight: string }[];
  components: { name: string; archetype: string; variants?: object; roles?: object }[];
  flows: { name: string; screens: object }[];
};

export type Subject = { source: string; doc: Doc; Gallery: ComponentType; flow: (name: string) => ComponentType | undefined };

const flowIn = (pkg: object) => (name: string) => (pkg as Record<string, ComponentType | undefined>)[`${name}Flow`];

export const subjects = {
  Starter: { source: "design/system.json", doc: starterDoc as unknown as Doc, Gallery: starter.Gallery, flow: flowIn(starter) },
  "This tool": { source: "design/tool.json", doc: workbenchDoc as unknown as Doc, Gallery: workbench.Gallery, flow: flowIn(workbench) },
} satisfies Record<string, Subject>;

export type SubjectName = keyof typeof subjects;
export const subjectNames = Object.keys(subjects) as SubjectName[];

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

export function componentDetail(c: Doc["components"][number]): string {
  if (c.roles) return count(Object.keys(c.roles).length, "role");
  if (c.variants) return count(Object.keys(c.variants).length, "variant");
  return "";
}
export const flowDetail = (f: Doc["flows"][number]) => count(Object.keys(f.screens).length, "screen");

export const tokenTabs = ["Colors", "Spacing", "Radius", "Type"] as const;
export type TokenTab = (typeof tokenTabs)[number];

export function tokenEntries(doc: Doc, tab: TokenTab): { title: string; value: string }[] {
  switch (tab) {
    case "Colors": return doc.colors.map((c) => ({ title: c.name, value: `${c.light} / ${c.dark ?? c.light}` }));
    case "Spacing": return doc.spacing.map((s) => ({ title: s.name, value: `${s.value}dp` }));
    case "Radius": return doc.radius.map((r) => ({ title: r.name, value: `${r.value}dp` }));
    case "Type": return doc.typography.map((t) => ({ title: t.name, value: `${t.fontSize}/${t.fontWeight}` }));
  }
}
