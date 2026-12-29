import { describe, expect, it } from "vitest";

import { validateDesignSystem } from "./index";
import { validateKitScreens } from "./kitScreens";
import type { KitManifest } from "@components/kit";
import type { DesignSystem } from "@components/schema";

/** Minimal valid kit manifest with Button (required: label, onPress) and Text (no required). */
const KIT: KitManifest = {
  schemaVersion: 1,
  packageName: "@example/ds",
  entryFile: "src/index.ts",
  extractedAt: "2024-01-01",
  components: [
    {
      name: "Button",
      importSpecifier: "@example/ds",
      sourceFile: "src/Button.tsx",
      inheritedPropCount: 0,
      props: [
        { name: "label", required: true, prop: { kind: "string" } },
        { name: "onPress", required: true, prop: { kind: "callback", params: "() => void" } },
        {
          name: "variant",
          required: false,
          prop: { kind: "enum", values: ["primary", "secondary"] },
        },
        { name: "loading", required: false, prop: { kind: "boolean" } },
      ],
    },
    {
      name: "Text",
      importSpecifier: "@example/ds",
      sourceFile: "src/Text.tsx",
      inheritedPropCount: 0,
      props: [
        { name: "children", required: false, prop: { kind: "node" } },
      ],
    },
  ],
};

function ds(screens: DesignSystem["screens"]): DesignSystem {
  return {
    metadata: { name: "Test", version: "0.0.1", packageName: "@t/t" },
    colors: [],
    spacing: [],
    radius: [],
    typography: [],
    components: [],
    flows: [],
    screens,
  };
}

describe("typed row field expressions", () => {
  it.each([
    ["string", "string", true], ["number", "number", true], ["boolean", "boolean", true],
    ["string", "boolean", false], ["number", "string", false], ["boolean", "number", false],
  ] as const)("checks row %s against prop %s", (rowType, propType, valid) => {
    const kit: KitManifest = { ...KIT, components: [...KIT.components, {
      name: "Value", importSpecifier: "@example/ds", sourceFile: "Value.tsx", inheritedPropCount: 0,
      props: [{ name: "value", required: true, prop: { kind: propType } }],
    }] };
    const issues = validateKitScreens(ds({ Rows: {
      model: { rows: { list: { value: rowType } } }, actions: {},
      states: { ready: { root: { c: "Text", props: { children: {
        each: "rows", as: { c: "Value", props: { value: { item: "value" } } },
      } } } } },
      scenarios: { example: { state: "ready", model: { rows: [] } } },
    } }), kit);
    if (valid) expect(issues).toEqual([]);
    else expect(issues).toContainEqual({
      path: "screens.Rows.states.ready.root.props.children.as.props.value",
      message: `Prop 'value' expects ${propType}, but row field 'value' is '${rowType}'. Use a matching row field or change the prop.`,
    });
  });
});

describe("scenario list data", () => {
  const check = (model: Record<string, unknown>) => {
    const result = validateDesignSystem(ds({ Home: {
      model: { rows: { list: { id: "string", done: "boolean" } }, tags: "string[]" }, actions: {},
      states: { ready: { root: { c: "Text", props: { children: { each: "rows", as: { c: "Text", props: { children: { item: "id" } } } } } } } },
      scenarios: { a: { state: "ready", model } },
    } } as DesignSystem["screens"]), KIT);
    return result.ok ? [] : result.issues;
  };
  const at = "screens.Home.scenarios.a.model";

  it("accepts rows, text arrays and empty lists", () => {
    expect(check({ rows: [{ id: "1", done: false }], tags: ["x"] })).toEqual([]);
    expect(check({ rows: [], tags: [] })).toEqual([]);
  });

  it.each([
    ["a name instead of rows", { rows: "four", tags: [] }, `${at}.rows`, "expects an array of rows"],
    ["a missing row field", { rows: [{ id: "1" }], tags: [] }, `${at}.rows[0].done`, "is missing 'done'"],
    ["an unknown row field", { rows: [{ id: "1", done: true, x: 1 }], tags: [] }, `${at}.rows[0].x`, "unexpected field 'x'"],
    ["a wrong row type", { rows: [{ id: 1, done: true }], tags: [] }, `${at}.rows[0].id`, "expects string, got number"],
    ["text instead of rows", { rows: ["1"], tags: [] }, `${at}.rows[0]`, "must be an object"],
    ["text for a text array", { rows: [], tags: "x" }, `${at}.tags`, "expects an array of text"],
  ])("rejects %s", (_name, model, path, message) => {
    expect(check(model)).toEqual([{ path, message: expect.stringContaining(message) }]);
  });
});

describe("validateKitScreens – rail 1: component exists", () => {
  it("passes for known components", () => {
    const errs = validateKitScreens(
      ds({
        Home: {
          model: {},
          actions: {},
          states: { ready: { root: { c: "Button", props: { label: "Go", onPress: { action: "GO" } } } } },
          scenarios: { a: { state: "ready", model: {} } },
        },
      }),
      KIT,
    );
    expect(errs.filter((e) => e.message.includes("component"))).toHaveLength(0);
  });

  it("errors for unknown component", () => {
    const errs = validateKitScreens(
      ds({
        Home: {
          model: {},
          actions: {},
          states: { ready: { root: { c: "GhostPicker" } } },
          scenarios: { a: { state: "ready", model: {} } },
        },
      }),
      KIT,
    );
    expect(errs.some((e) => e.message.includes("GhostPicker"))).toBe(true);
  });
});

describe("validateKitScreens – rail 2 & 3: prop exists and required props", () => {
  it("errors when required prop is missing", () => {
    const errs = validateKitScreens(
      ds({
        Home: {
          model: {},
          actions: {},
          // Button requires label + onPress; only label provided
          states: { ready: { root: { c: "Button", props: { label: "Go" } } } },
          scenarios: { a: { state: "ready", model: {} } },
        },
      }),
      KIT,
    );
    expect(errs.some((e) => e.message.includes("onPress") && e.message.includes("Required"))).toBe(true);
  });

  it("errors for unknown prop", () => {
    const errs = validateKitScreens(
      ds({
        Home: {
          model: {},
          actions: {},
          states: {
            ready: {
              root: {
                c: "Button",
                props: {
                  label: "Go",
                  onPress: { action: "GO" },
                  noProp: "bad",
                },
              },
            },
          },
          scenarios: { a: { state: "ready", model: {} } },
        },
      }),
      KIT,
    );
    expect(errs.some((e) => e.message.includes("noProp"))).toBe(true);
  });
});

describe("validateKitScreens – rail 4: prop kind check", () => {
  it("errors when string given for callback prop", () => {
    const errs = validateKitScreens(
      ds({
        Home: {
          model: {},
          actions: {},
          states: {
            ready: {
              root: {
                c: "Button",
                props: { label: "Go", onPress: "not-a-callback" },
              },
            },
          },
          scenarios: { a: { state: "ready", model: {} } },
        },
      }),
      KIT,
    );
    expect(errs.some((e) => e.message.includes("onPress"))).toBe(true);
  });

  it("errors when non-string given for string prop", () => {
    const errs = validateKitScreens(
      ds({
        Home: {
          model: {},
          actions: {},
          states: {
            ready: {
              root: {
                c: "Button",
                props: { label: 42, onPress: { action: "GO" } },
              },
            },
          },
          scenarios: { a: { state: "ready", model: {} } },
        },
      }),
      KIT,
    );
    expect(errs.some((e) => e.message.includes("label"))).toBe(true);
  });

  it("errors for wrong enum value", () => {
    const errs = validateKitScreens(
      ds({
        Home: {
          model: {},
          actions: {},
          states: {
            ready: {
              root: {
                c: "Button",
                props: { label: "Go", onPress: { action: "GO" }, variant: "danger" },
              },
            },
          },
          scenarios: { a: { state: "ready", model: {} } },
        },
      }),
      KIT,
    );
    expect(errs.some((e) => e.message.includes("variant") && e.message.includes("danger"))).toBe(true);
  });
});

describe("validateKitScreens – rail 5: bind/item scope", () => {
  it("errors for unknown bind field", () => {
    const errs = validateKitScreens(
      ds({
        Home: {
          model: { name: "string" },
          actions: {},
          states: {
            ready: {
              root: { c: "Button", props: { label: { bind: "ghost" }, onPress: { action: "GO" } } },
            },
          },
          scenarios: { a: { state: "ready", model: { name: "X" } } },
        },
      }),
      KIT,
    );
    expect(errs.some((e) => e.message.includes("ghost"))).toBe(true);
  });
});

describe("validateKitScreens – rail 6: copy key resolution", () => {
  it("errors for unknown copy key", () => {
    const errs = validateKitScreens(
      ds({
        Home: {
          model: {},
          actions: {},
          states: {
            ready: {
              root: {
                c: "Button",
                props: { label: { copy: "missing.key" }, onPress: { action: "GO" } },
              },
            },
          },
          scenarios: { a: { state: "ready", model: {} } },
        },
      }),
      KIT,
    );
    expect(errs.some((e) => e.message.includes("missing.key"))).toBe(true);
  });

  it("passes when copy key exists", () => {
    const source: DesignSystem = {
      ...ds({
        Home: {
          model: {},
          actions: {},
          states: {
            ready: {
              root: {
                c: "Button",
                props: { label: { copy: "cta" }, onPress: { action: "GO" } },
              },
            },
          },
          scenarios: { a: { state: "ready", model: {} } },
        },
      }),
      copy: { cta: "Go" },
    };
    const errs = validateKitScreens(source, KIT);
    expect(errs.filter((e) => e.message.includes("cta"))).toHaveLength(0);
  });
});

describe("validateKitScreens – rail 7: action declared", () => {
  it("errors for undeclared action", () => {
    const errs = validateKitScreens(
      ds({
        Home: {
          model: {},
          actions: { GO: null },
          states: {
            ready: {
              root: { c: "Button", props: { label: "Go", onPress: { action: "LAUNCH" } } },
            },
          },
          scenarios: { a: { state: "ready", model: {} } },
        },
      }),
      KIT,
    );
    expect(errs.some((e) => e.message.includes("LAUNCH"))).toBe(true);
  });
});

describe("validateKitScreens – scenario coverage", () => {
  it("errors when scenario references missing state", () => {
    const errs = validateKitScreens(
      ds({
        Home: {
          model: {},
          actions: {},
          states: { ready: { root: { c: "Text" } } },
          scenarios: { a: { state: "ghost", model: {} } },
        },
      }),
      KIT,
    );
    expect(errs.some((e) => e.message.includes("ghost"))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Regression tests for 5 correctness bug-fixes
// ---------------------------------------------------------------------------

/** Kit with Card (required node icon, no children prop) and List (node items) */
const KIT_EXTENDED: KitManifest = {
  ...KIT,
  components: [
    ...KIT.components,
    {
      name: "Card",
      importSpecifier: "@example/ds",
      sourceFile: "src/Card.tsx",
      inheritedPropCount: 0,
      props: [
        { name: "title", required: true, prop: { kind: "string" } },
        { name: "icon", required: true, prop: { kind: "node" } },
        // no 'children' prop intentionally
      ],
    },
    {
      name: "List",
      importSpecifier: "@example/ds",
      sourceFile: "src/List.tsx",
      inheritedPropCount: 0,
      props: [
        { name: "items", required: true, prop: { kind: "node" } },
        { name: "loading", required: false, prop: { kind: "boolean" } },
        { name: "count", required: false, prop: { kind: "number" } },
        { name: "variant", required: false, prop: { kind: "enum", values: ["compact", "full"] } },
        { name: "onSelect", required: false, prop: { kind: "callback", params: "() => void" } },
      ],
    },
  ],
};

describe("fix 1: required non-children node prop not satisfied by el.children", () => {
  it("errors when required node prop 'icon' missing even if children present", () => {
    const errs = validateKitScreens(
      ds({
        Home: {
          model: {},
          actions: {},
          states: {
            ready: {
              root: {
                c: "Card",
                props: { title: "Hello" },
                children: [{ c: "Text" }], // should NOT satisfy icon
              },
            },
          },
          scenarios: { a: { state: "ready", model: {} } },
        },
      }),
      KIT_EXTENDED,
    );
    expect(errs.some((e) => e.message.includes("Required") && e.message.includes("icon"))).toBe(true);
  });

  it("passes when required node prop 'icon' supplied explicitly", () => {
    const errs = validateKitScreens(
      ds({
        Home: {
          model: {},
          actions: {},
          states: {
            ready: {
              root: {
                c: "Card",
                props: { title: "Hello", icon: { c: "Text" } },
              },
            },
          },
          scenarios: { a: { state: "ready", model: {} } },
        },
      }),
      KIT_EXTENDED,
    );
    expect(errs.some((e) => e.message.includes("Required") && e.message.includes("icon"))).toBe(false);
  });
});

describe("fix 2: children on component with no children prop", () => {
  it("errors when children supplied to Button (no children prop)", () => {
    const errs = validateKitScreens(
      ds({
        Home: {
          model: {},
          actions: {},
          states: {
            ready: {
              root: {
                c: "Button",
                props: { label: "Go", onPress: { action: "GO" } },
                children: [{ c: "Text" }],
              },
            },
          },
          scenarios: { a: { state: "ready", model: {} } },
        },
      }),
      KIT,
    );
    expect(errs.some((e) => e.message.includes("no 'children' prop"))).toBe(true);
  });

  it("passes when children supplied to Text (has children prop)", () => {
    const errs = validateKitScreens(
      ds({
        Home: {
          model: {},
          actions: {},
          states: {
            ready: {
              root: { c: "Text", children: [{ c: "Text" }] },
            },
          },
          scenarios: { a: { state: "ready", model: {} } },
        },
      }),
      KIT,
    );
    expect(errs.some((e) => e.message.includes("no 'children' prop"))).toBe(false);
  });
});

describe("fix 3a: each only on node props", () => {
  it("errors when each used on a string prop", () => {
    const errs = validateKitScreens(
      ds({
        Home: {
          model: { rows: { list: { id: "string" } } },
          actions: {},
          states: {
            ready: {
              root: {
                c: "Button",
                props: {
                  label: { each: "rows", as: { c: "Text" } },
                  onPress: { action: "GO" },
                },
              },
            },
          },
          scenarios: { a: { state: "ready", model: {} } },
        },
      }),
      KIT,
    );
    expect(errs.some((e) => e.message.includes("each") && e.message.includes("node"))).toBe(true);
  });

  it("passes when each used on a node prop", () => {
    const errs = validateKitScreens(
      ds({
        Home: {
          model: { rows: { list: { id: "string" } } },
          actions: {},
          states: {
            ready: {
              root: {
                c: "List",
                props: { items: { each: "rows", as: { c: "Text" } } },
              },
            },
          },
          scenarios: { a: { state: "ready", model: {} } },
        },
      }),
      KIT_EXTENDED,
    );
    expect(errs.some((e) => e.message.includes("each") && e.message.includes("node"))).toBe(false);
  });
});

describe("fix 3b: item not on callback props", () => {
  it("errors when item used on a callback prop inside each", () => {
    const errs = validateKitScreens(
      ds({
        Home: {
          model: { rows: { list: { id: "string" } } },
          actions: {},
          states: {
            ready: {
              root: {
                c: "List",
                props: {
                  items: {
                    each: "rows",
                    as: {
                      c: "Button",
                      props: {
                        label: { item: "id" },
                        onPress: { item: "id" }, // callback prop — error
                      },
                    },
                  },
                },
              },
            },
          },
          scenarios: { a: { state: "ready", model: {} } },
        },
      }),
      KIT_EXTENDED,
    );
    expect(errs.some((e) => e.message.includes("item") && e.message.includes("callback"))).toBe(true);
  });

  it("passes when item used on a string prop inside each", () => {
    const errs = validateKitScreens(
      ds({
        Home: {
          model: { rows: { list: { id: "string" } } },
          actions: {},
          states: {
            ready: {
              root: {
                c: "List",
                props: {
                  items: {
                    each: "rows",
                    as: {
                      c: "Button",
                      props: {
                        label: { item: "id" },
                        onPress: { action: "GO" },
                      },
                    },
                  },
                },
              },
            },
          },
          scenarios: { a: { state: "ready", model: {} } },
        },
      }),
      KIT_EXTENDED,
    );
    expect(errs.some((e) => e.message.includes("item") && e.message.includes("callback"))).toBe(false);
  });
});

describe("fix 3c: copy only on string or node props", () => {
  it("errors when copy used on a boolean prop", () => {
    const source: DesignSystem = {
      ...ds({
        Home: {
          model: {},
          actions: {},
          states: {
            ready: {
              root: {
                c: "Button",
                props: { label: "Go", onPress: { action: "GO" }, loading: { copy: "sendCta" } },
              },
            },
          },
          scenarios: { a: { state: "ready", model: {} } },
        },
      }),
      copy: { sendCta: "Send" },
    };
    const errs = validateKitScreens(source, KIT);
    expect(errs.some((e) => e.message.includes("copy") && e.message.includes("boolean"))).toBe(true);
  });

  it("passes when copy used on a string prop", () => {
    const source: DesignSystem = {
      ...ds({
        Home: {
          model: {},
          actions: {},
          states: {
            ready: {
              root: {
                c: "Button",
                props: { label: { copy: "sendCta" }, onPress: { action: "GO" } },
              },
            },
          },
          scenarios: { a: { state: "ready", model: {} } },
        },
      }),
      copy: { sendCta: "Send" },
    };
    const errs = validateKitScreens(source, KIT);
    expect(errs.filter((e) => e.message.includes("sendCta"))).toHaveLength(0);
  });
});

describe("fix 4: scenario.model extra fields rejected", () => {
  it("errors when scenario model has undeclared fields", () => {
    const errs = validateKitScreens(
      ds({
        Home: {
          model: { name: "string" },
          actions: {},
          states: { ready: { root: { c: "Text" } } },
          scenarios: { a: { state: "ready", model: { name: "Alice", extra: "surprise" } } },
        },
      }),
      KIT,
    );
    expect(errs.some((e) => e.message.includes("extra") && e.message.includes("not declared"))).toBe(true);
  });

  it("passes when scenario model matches spec.model exactly", () => {
    const errs = validateKitScreens(
      ds({
        Home: {
          model: { name: "string" },
          actions: {},
          states: { ready: { root: { c: "Text" } } },
          scenarios: { a: { state: "ready", model: { name: "Alice" } } },
        },
      }),
      KIT,
    );
    expect(errs.filter((e) => e.message.includes("not declared"))).toHaveLength(0);
  });
});

describe("fix 5: copy.vars bind references validated against model", () => {
  it("errors when vars bind references unknown model field", () => {
    const source: DesignSystem = {
      ...ds({
        Home: {
          model: { name: "string" },
          actions: {},
          states: {
            ready: {
              root: {
                c: "Button",
                props: {
                  label: { copy: "greet", vars: { who: { bind: "ghost" } } },
                  onPress: { action: "GO" },
                },
              },
            },
          },
          scenarios: { a: { state: "ready", model: { name: "Alice" } } },
        },
      }),
      copy: { greet: "Hello {who}" },
    };
    const errs = validateKitScreens(source, KIT);
    expect(errs.some((e) => e.message.includes("ghost") && e.message.includes("model"))).toBe(true);
  });

  it("passes when vars bind references a known model field", () => {
    const source: DesignSystem = {
      ...ds({
        Home: {
          model: { name: "string" },
          actions: {},
          states: {
            ready: {
              root: {
                c: "Button",
                props: {
                  label: { copy: "greet", vars: { who: { bind: "name" } } },
                  onPress: { action: "GO" },
                },
              },
            },
          },
          scenarios: { a: { state: "ready", model: { name: "Alice" } } },
        },
      }),
      copy: { greet: "Hello {who}" },
    };
    const errs = validateKitScreens(source, KIT);
    expect(errs.filter((e) => e.message.includes("greet"))).toHaveLength(0);
  });
});
