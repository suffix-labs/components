import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { KitManifest } from "@components/kit";
import { designSystemSchema, starterDesignSystem, type DesignSystem } from "@components/schema";
import { compareVersions, contractOf, diffContracts, levelOf, nextVersion, release, setVersion, statusOf } from "./release";

const kit = {
  schemaVersion: 1, packageName: "test-kit", entryFile: "index.ts", extractedAt: "2026-12-29T00:00:00Z",
  components: [{ name: "Label", importSpecifier: "test-kit", sourceFile: "index.ts", props: ["OPEN", "SAVE"].map((name) => ({ name, required: false, prop: { kind: "callback", params: "" } })), inheritedPropCount: 0 }],
} as KitManifest;

function design(edit: (d: any) => void = () => {}): DesignSystem {
  const d: any = {
    ...starterDesignSystem(),
    screens: { Home: {
      model: { title: "string", rows: { list: { id: "string" } } },
      actions: { OPEN: "string" },
      states: { ready: { root: { c: "Label" } } },
      scenarios: { a: { state: "ready", model: { title: "Hi", rows: [] } } },
    } },
  };
  d.metadata.version = "0.1.0";
  edit(d);
  // Keep the edited design valid: use every action, and give each state complete example data.
  const example: Record<string, unknown> = { string: "x", number: 1, boolean: true };
  for (const screen of Object.values<any>(d.screens)) {
    const props = Object.fromEntries(Object.entries(screen.actions).map(([k, v]) => [k, v === null ? { action: k } : { action: k, withValue: true }]));
    const model = Object.fromEntries(Object.entries<any>(screen.model).map(([k, t]) => [k, typeof t === "string" ? example[t] : []]));
    screen.states = Object.fromEntries(Object.keys(screen.states).map((s) => [s, { root: { c: "Label", props } }]));
    screen.scenarios = Object.fromEntries(Object.keys(screen.states).map((s) => [s, { state: s, model }]));
  }
  return designSystemSchema.parse(d);
}
const diff = (edit: (d: any) => void) => diffContracts(contractOf(design(), kit), contractOf(design(edit), kit));

describe("what counts as breaking", () => {
  it("sees no change in the same design, or in the version number alone", () => {
    expect(diff(() => {})).toEqual([]);
    expect(diff((d) => { d.metadata.version = "9.0.0"; })).toEqual([]);
  });

  it.each<[string, (d: any) => void, string, string]>([
    ["added data field", (d) => { d.screens.Home.model.x = "string"; }, "breaking", "screens.Home.model.x"],
    ["removed data field", (d) => { delete d.screens.Home.model.title; }, "breaking", "screens.Home.model.title"],
    ["changed data field", (d) => { d.screens.Home.model.title = "number"; }, "breaking", "screens.Home.model.title"],
    ["added row field", (d) => { d.screens.Home.model.rows.list.done = "boolean"; }, "breaking", "screens.Home.model.rows[].done"],
    ["added callback", (d) => { d.screens.Home.actions.SAVE = null; }, "breaking", "screens.Home.actions.SAVE"],
    ["changed callback", (d) => { d.screens.Home.actions.OPEN = null; }, "breaking", "screens.Home.actions.OPEN"],
    ["added state", (d) => { d.screens.Home.states.empty = { root: { c: "Label" } }; }, "feature", "screens.Home.states.empty"],
    ["removed state", (d) => { d.screens.Home.states = { other: {} }; }, "breaking", "screens.Home.states.ready"],
    ["added screen", (d) => { d.screens.Next = structuredClone(d.screens.Home); }, "feature", "screens.Next"],
    ["removed screen", (d) => { d.screens = {}; }, "breaking", "screens.Home"],
    ["added color", (d) => { d.colors = [...d.colors, { name: "brandNew", light: "#FFFFFF" }]; }, "feature", "tokens.colors.brandNew"],
    ["changed color", (d) => { d.colors = d.colors.map((c: any, i: number) => (i ? c : { ...c, light: "#123456" })); }, "fix", "output"],
    ["renamed package", (d) => { d.metadata.packageName = "@x/y"; }, "breaking", "packageName"],
  ])("%s", (_name, edit, level, path) => {
    const changes = diff(edit);
    expect(levelOf(changes)).toBe(level);
    expect(changes.map((c) => c.path)).toContain(path);
  });

  it("treats a removed flow as breaking and an added one as a feature", () => {
    const bare = (d: any) => { d.flows = []; };
    const [withFlow, without] = [contractOf(design(), kit), contractOf(design(bare), kit)];
    expect(Object.keys(withFlow.flows).length).toBeGreaterThan(0);
    expect(levelOf(diffContracts(withFlow, without))).toBe("breaking");
    expect(levelOf(diffContracts(without, withFlow))).toBe("feature");
  });
});

describe("versions", () => {
  it.each([
    ["0.1.3", "breaking", "0.2.0"], ["0.1.3", "feature", "0.1.4"], ["0.1.3", "fix", "0.1.4"], ["0.1.3", "none", "0.1.3"],
    ["1.2.3", "breaking", "2.0.0"], ["1.2.3", "feature", "1.3.0"], ["1.2.3", "fix", "1.2.4"],
  ] as const)("%s + %s = %s", (from, level, to) => expect(nextVersion(from, level)).toBe(to));

  it("compares numerically", () => expect(compareVersions("0.10.0", "0.9.0")).toBeGreaterThan(0));

  it("edits only the version, and refuses when it is ambiguous", () => {
    expect(setVersion(`a = { version: "0.1.0" } // 0.1.0`, "0.1.0", "0.2.0")).toBe(`a = { version: "0.2.0" } // 0.1.0`);
    expect(setVersion(`{"version": "0.1.0"}`, "0.1.0", "0.2.0")).toBe(`{"version": "0.2.0"}`);
    expect(() => setVersion(`version: "0.1.0", version: "0.1.0"`, "0.1.0", "0.2.0")).toThrow(/yourself/);
  });
});

describe("release", () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

  it("records, detects, bumps, then settles", () => {
    const dir = mkdtempSync(join(tmpdir(), "ds-release-")); dirs.push(dir);
    const path = join(dir, "app.json");
    const save = (d: DesignSystem) => writeFileSync(path, JSON.stringify(d, null, 2));
    const load = () => designSystemSchema.parse(JSON.parse(readFileSync(path, "utf8")));

    save(design());
    expect(release(load(), kit, path).version).toBe("0.1.0");
    expect(statusOf(load(), kit, path)).toMatchObject({ released: "0.1.0", level: "none", versionOk: true });

    save(design((d) => { d.screens.Home.actions.SAVE = null; }));
    expect(statusOf(load(), kit, path)).toMatchObject({ level: "breaking", next: "0.2.0", versionOk: false });
    expect(release(load(), kit, path).version).toBe("0.2.0");
    expect(load().metadata.version).toBe("0.2.0");
    expect(statusOf(load(), kit, path)).toMatchObject({ released: "0.2.0", level: "none", versionOk: true });
    expect(release(load(), kit, path).version).toBe("0.2.0");

    const log = readFileSync(join(dir, "releases/app.md"), "utf8");
    expect(log.match(/^## /gm)).toHaveLength(2);
    expect(log.indexOf("## 0.2.0")).toBeLessThan(log.indexOf("## 0.1.0"));
    expect(log).toContain("screens.Home.actions.SAVE");
  });

  it("keeps a higher version chosen by hand", () => {
    const dir = mkdtempSync(join(tmpdir(), "ds-release-")); dirs.push(dir);
    const path = join(dir, "app.json");
    writeFileSync(path, JSON.stringify(design()));
    release(design(), kit, path);
    const next = design((d) => { d.metadata.version = "1.0.0"; });
    writeFileSync(path, JSON.stringify(next));
    expect(release(next, kit, path).version).toBe("1.0.0");
  });
});
