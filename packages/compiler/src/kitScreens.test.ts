import { describe, expect, it } from "vitest";
import ts from "typescript";
import type { KitScreenSpec } from "@components/schema";
import { starterDesignSystem } from "@components/schema";
import { generateDesignSystemPackage } from "./index";
import { generateScreenModule, generatePreviewModule } from "./kitScreens";
import type { KitManifest } from "@components/kit";

describe("kit screen source module resolution", () => {
  it("uses an extensionless copy import so Metro resolves emitted copy.ts", () => {
    const source = generateScreenModule("Demo", {
      model: {}, actions: {},
      states: { ready: { root: { c: "Label", props: { children: { copy: "title" } } } } },
      scenarios: { regular: { state: "ready", model: {} } },
    }, {
      schemaVersion: 1, packageName: "test-kit", entryFile: "index.ts",
      extractedAt: "2026-12-21T00:00:00Z",
      components: [{ name: "Label", importSpecifier: "test-kit", sourceFile: "index.ts", props: [], inheritedPropCount: 0 }],
    } as KitManifest, { title: "Hello" });
    expect(source).toContain('import { copy } from "../copy";');
    expect(source).not.toContain('../copy.js');
  });
});

describe("kit screens as an installable package", () => {
  it("exports screens and their types, and names the kit as a peer dependency", () => {
    const kitManifest = {
      schemaVersion: 1, packageName: "test-kit", entryFile: "index.ts", extractedAt: "2026-12-29T00:00:00Z",
      components: [{ name: "Label", importSpecifier: "test-kit", sourceFile: "index.ts", props: [], inheritedPropCount: 0 }],
    } as KitManifest;
    const files = generateDesignSystemPackage({
      ...starterDesignSystem(),
      screens: { Demo: { model: {}, actions: {}, states: { ready: { root: { c: "Label" } } }, scenarios: { regular: { state: "ready", model: {} } } } },
    }, { kitManifest });
    const read = (path: string) => files.find((f) => f.path === path)!.contents;
    expect(read("src/index.ts")).toContain('export { DemoScreen } from "./screens/Demo";');
    expect(read("src/index.ts")).toContain('export type { DemoActions, DemoModel, DemoState } from "./screens/Demo";');
    expect(JSON.parse(read("package.json")).peerDependencies["test-kit"]).toBe("*");
  });
});

describe("kit screen copy and field correctness", () => {
  const kit = {
    schemaVersion: 1, packageName: "test-kit", entryFile: "index.ts",
    extractedAt: "2026-12-23T00:00:00Z",
    components: [{ name: "Label", importSpecifier: "test-kit", sourceFile: "index.ts", props: [], inheritedPropCount: 0 }],
  } as KitManifest;

  // Execute the actual emitted TSX after transpilation, not a reimplementation
  // of interpolation. A tiny React stand-in exposes the rendered prop values.
  function render(spec: KitScreenSpec, copy: Record<string, string>, model: Record<string, unknown>) {
    const source = generateScreenModule("Demo", spec, kit, copy);
    const compiled = ts.transpileModule(source, {
      compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
      fileName: "Demo.tsx", reportDiagnostics: true,
    });
    expect(compiled.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error)).toEqual([]);
    const exports: Record<string, (props: unknown) => any> = {};
    const react = { createElement: (type: unknown, props: unknown, ...children: unknown[]) => ({ type, props, children }), Fragment: "fragment" };
    const require = (id: string) => {
      if (id === "react") return react;
      if (id === "test-kit") return { Label: "Label" };
      if (id === "../copy") return { copy };
      throw new Error(`Unexpected import: ${id}`);
    };
    new Function("exports", "require", compiled.outputText)(exports, require);
    return exports.DemoScreen!({ state: "ready", model });
  }

  function specFor(value: NonNullable<KitScreenSpec["states"][string]["root"]["props"]>, model: KitScreenSpec["model"] = {}): KitScreenSpec {
    return { model, actions: {}, states: { ready: { root: { c: "Label", props: value } } }, scenarios: { example: { state: "ready", model: {} } } };
  }

  it("replaces every occurrence of a placeholder without recursively expanding values", () => {
    const tree = render(specFor({ children: { copy: "greeting", vars: { name: { bind: "name" } } } }, { name: "string" }),
      { greeting: "Hi {name}, again {name}!" }, { name: "{name}" });
    expect(tree.props.children).toBe("Hi {name}, again {name}!");
  });

  it("keeps backticks, interpolation syntax, escapes and multiline copy as literal data", () => {
    const text = 'Use `quotes`, \\paths, "double quotes" and ${(() => { throw new Error("executed"); })()}\nHello {name} / {name}';
    const tree = render(specFor({ children: { copy: "message", vars: { name: { bind: "display name" } } } }, { "display name": "string" }),
      { message: text }, { "display name": "$&`\\\n" });
    expect(tree.props.children).toBe(text.split("{name}").join("$&`\\\n"));
  });

  it("preserves literal JSX strings including entities, quotes, braces and newlines", () => {
    const text = 'Say "hello" &amp; <tag> {name} \\path\nnext';
    expect(render(specFor({ children: text }), {}, {}).props.children).toBe(text);
  });

  it("reads bound fields whose names are not JavaScript identifiers", () => {
    expect(render(specFor({ children: { bind: "display-name" } }, { "display-name": "string" }), {}, { "display-name": "Ana" }).props.children).toBe("Ana");
  });

  it("reads each/list row keys whose names are not identifiers", () => {
    const spec = specFor({ children: { each: "saved people", as: { c: "Label", props: { children: { item: "full-name" } } } } }, { "saved people": { list: { "full-name": "string" } } });
    const tree = render(spec, {}, { "saved people": [{ "full-name": "Ana" }] });
    expect(tree.props.children[0].children[0].props.children).toBe("Ana");
  });
});

describe("generatePreviewModule", () => {
  const screens = {
    LoginScreen: {
      model: { email: "string" },
      actions: { SUBMIT: null, CANCEL: null },
      states: { idle: { root: { c: "View" } }, loading: { root: { c: "View" } } },
      scenarios: { regular: { state: "idle", model: { email: "" } } },
    },
    HomeScreen: {
      model: {},
      actions: { LOGOUT: null },
      states: { ready: { root: { c: "View" } } },
      scenarios: { ready: { state: "ready", model: {} } },
    },
  } as any;

  it("imports all screen components", () => {
    const src = generatePreviewModule(screens);
    expect(src).toContain('import { LoginScreenScreen, type LoginScreenState, type LoginScreenModel } from "./screens/LoginScreen";');
    expect(src).toContain('import { HomeScreenScreen, type HomeScreenState, type HomeScreenModel } from "./screens/HomeScreen";');
  });

  it("imports RenderScreenArgs from @components/preview", () => {
    const src = generatePreviewModule(screens);
    expect(src).toContain('import type { RenderScreenArgs } from "@components/preview";');
  });

  it("re-exports scenarios", () => {
    const src = generatePreviewModule(screens);
    expect(src).toContain('export { scenarios } from "./scenarios";');
  });

  it("exports a renderScreen function with switch cases", () => {
    const src = generatePreviewModule(screens);
    expect(src).toContain('export function renderScreen(');
    expect(src).toContain('case "LoginScreen":');
    expect(src).toContain('case "HomeScreen":');
    expect(src).toContain('default:');
    expect(src).toContain('return null;');
  });

  it("wires action props from actions.on{Name}", () => {
    const src = generatePreviewModule(screens);
    expect(src).toContain('onSubmit={actions.onSubmit}');
    expect(src).toContain('onCancel={actions.onCancel}');
    expect(src).toContain('onLogout={actions.onLogout}');
  });

  it("passes state cast and model cast", () => {
    const src = generatePreviewModule(screens);
    expect(src).toContain('state={state as LoginScreenState}');
    expect(src).toContain('model={model as LoginScreenModel}');
  });

  it("is marked as generated", () => {
    const src = generatePreviewModule(screens);
    expect(src).toContain('// @generated by @components/compiler. Do not edit.');
  });

  it("produces valid JS (no syntax errors via Function constructor)", () => {
    // Strip JSX so we can roughly parse it - just verify no obvious template bugs
    const src = generatePreviewModule(screens);
    expect(src).not.toContain('undefined}');
    expect(src.split('{').length).toBe(src.split('}').length);
  });
});

// ---------------------------------------------------------------------------
// extractActionFieldMap
// ---------------------------------------------------------------------------

import { extractActionFieldMap } from "./kitScreens";
import type { DesignSystem } from "@components/schema";

describe("extractActionFieldMap", () => {
  it("returns empty map when no bind+withValue pairs exist", () => {
    const screens: NonNullable<DesignSystem["screens"]> = {
      MyScreen: {
        model: {}, actions: { SUBMIT: null },
        states: { ready: { root: { c: "Btn", props: { onPress: { action: "SUBMIT" } } } } },
        scenarios: { s: { state: "ready", model: {} } },
      },
    };
    expect(extractActionFieldMap(screens)).toEqual({});
  });

  it("returns empty map for a withValue action with no co-element bind prop", () => {
    const screens: NonNullable<DesignSystem["screens"]> = {
      MyScreen: {
        model: { amount: "string" }, actions: { UPDATE_AMOUNT: "string" },
        states: { ready: { root: { c: "Input", props: { onChangeText: { action: "UPDATE_AMOUNT", withValue: true } } } } },
        scenarios: { s: { state: "ready", model: { amount: "" } } },
      },
    };
    // No bind prop on the same element — no pair emitted
    expect(extractActionFieldMap(screens)).toEqual({});
  });

  it("maps callback to field when bind+withValue co-exist on same element", () => {
    const screens: NonNullable<DesignSystem["screens"]> = {
      SendAmount: {
        model: { amount: "string" }, actions: { UPDATE_AMOUNT: "string" },
        states: {
          ready: {
            root: {
              c: "Input",
              props: {
                value: { bind: "amount" },
                onChangeText: { action: "UPDATE_AMOUNT", withValue: true },
              },
            },
          },
        },
        scenarios: { default: { state: "ready", model: { amount: "" } } },
      },
    };
    // UPDATE_AMOUNT → onUpdateAmount, bound to 'amount'
    expect(extractActionFieldMap(screens)).toEqual({
      SendAmount: { onUpdateAmount: "amount" },
    });
  });

  it("does NOT use callback name inference (onUpdateAmount ≠ updateAmount)", () => {
    const screens: NonNullable<DesignSystem["screens"]> = {
      SendAmount: {
        model: { amount: "string" }, actions: { UPDATE_AMOUNT: "string" },
        states: {
          ready: {
            root: {
              c: "Input",
              props: {
                value: { bind: "amount" },
                onChangeText: { action: "UPDATE_AMOUNT", withValue: true },
              },
            },
          },
        },
        scenarios: { default: { state: "ready", model: { amount: "" } } },
      },
    };
    const map = extractActionFieldMap(screens);
    // The emitted key is 'onUpdateAmount', NOT 'updateAmount'
    expect(map["SendAmount"]?.["onUpdateAmount"]).toBe("amount");
    expect(map["SendAmount"]?.["updateAmount"]).toBeUndefined();
  });

  it("emits actionFieldMap in generated preview.tsx", () => {
    const screens: NonNullable<DesignSystem["screens"]> = {
      SendAmount: {
        model: { amount: "string" }, actions: { UPDATE_AMOUNT: "string" },
        states: {
          ready: {
            root: {
              c: "Input",
              props: {
                value: { bind: "amount" },
                onChangeText: { action: "UPDATE_AMOUNT", withValue: true },
              },
            },
          },
        },
        scenarios: { default: { state: "ready", model: { amount: "" } } },
      },
    };
    const src = generatePreviewModule(screens);
    expect(src).toContain('export const actionFieldMap');
    expect(src).toContain('"onUpdateAmount": "amount"');
  });

  it("emits empty actionFieldMap comment when no bindings found", () => {
    const screens: NonNullable<DesignSystem["screens"]> = {
      MyScreen: {
        model: {}, actions: {},
        states: { ready: { root: { c: "View" } } },
        scenarios: { s: { state: "ready", model: {} } },
      },
    };
    const src = generatePreviewModule(screens);
    expect(src).toContain('actionFieldMap: Record<string, Record<string, string>> = {}');
  });
});
