/**
 * Kit screen validator: 7 rails.
 *
 * Rail 1: c is a kit component (close names on miss).
 * Rail 2: every prop exists; required props present.
 * Rail 3: prop types correct (enum/boolean/number/string/callback/node/style).
 * Rail 4: bind names a model field; item only inside each and names a row field.
 * Rail 5: copy keys exist; vars match placeholders; copy passes copyRules.
 * Rail 6: every action used by at least one state; every used action declared.
 * Rail 7: every state has a scenario; every scenario names a real state; scenario model complete/typed.
 */

import type {
  DesignSystem,
  KitScreenElement,
  KitScreenPropValue,
  KitScreenSpec,
} from "@components/schema";
import { checkCopy, type CopyRules } from "@components/copy";
import type { KitManifest, KitComponent, KitProp } from "@components/kit";
import type { ValidationIssue } from "./index.js";

// ---------------------------------------------------------------------------
// Closest match helper
// ---------------------------------------------------------------------------

function closestNames(name: string, known: string[], n = 5): string[] {
  function dist(a: string, b: string): number {
    const al = a.toLowerCase();
    const bl = b.toLowerCase();
    if (al === bl) return 0;
    if (al.includes(bl) || bl.includes(al)) return 1;
    // Simple edit distance
    const dp: number[][] = Array.from({ length: al.length + 1 }, (_, i) =>
      Array.from({ length: bl.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
    );
    for (let i = 1; i <= al.length; i++) {
      for (let j = 1; j <= bl.length; j++) {
        dp[i]![j] = al[i - 1] === bl[j - 1] ? dp[i - 1]![j - 1]! : 1 + Math.min(dp[i - 1]![j]!, dp[i]![j - 1]!, dp[i - 1]![j - 1]!);
      }
    }
    return dp[al.length]![bl.length]!;
  }
  return [...known]
    .sort((a, b) => dist(name, a) - dist(name, b))
    .slice(0, n);
}

// ---------------------------------------------------------------------------
// Placeholder extractor for copy text
// ---------------------------------------------------------------------------

const PLACEHOLDER_RE = /\{([^}]+)\}/g;

function extractPlaceholders(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(PLACEHOLDER_RE)) {
    out.push(m[1]!);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Scenario rows for list fields
// ---------------------------------------------------------------------------

function validateScenarioRows(
  field: string,
  val: unknown,
  rowFields: Record<string, string>,
  path: string,
  issues: ValidationIssue[],
): void {
  const known = Object.keys(rowFields);
  if (!Array.isArray(val)) {
    issues.push({
      path,
      message: `List field '${field}' expects an array of rows, got ${typeof val}. Write the rows in the scenario, each with: ${known.join(", ")}. Use [] for an empty list.`,
    });
    return;
  }
  val.forEach((row: unknown, i) => {
    const rowPath = `${path}[${i}]`;
    if (typeof row !== "object" || row === null || Array.isArray(row)) {
      issues.push({ path: rowPath, message: `Row ${i} of '${field}' must be an object with: ${known.join(", ")}.` });
      return;
    }
    const values = row as Record<string, unknown>;
    for (const key of Object.keys(values)) {
      if (!Object.hasOwn(rowFields, key)) {
        issues.push({
          path: `${rowPath}.${key}`,
          message: `Row ${i} of '${field}' has unexpected field '${key}'. Known row fields: ${known.join(", ")}.`,
        });
      }
    }
    for (const [key, expected] of Object.entries(rowFields)) {
      if (!Object.hasOwn(values, key)) {
        issues.push({ path: `${rowPath}.${key}`, message: `Row ${i} of '${field}' is missing '${key}' (${expected}).` });
      } else if (typeof values[key] !== expected) {
        issues.push({ path: `${rowPath}.${key}`, message: `Row field '${key}' expects ${expected}, got ${typeof values[key]}.` });
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Main entry
// ---------------------------------------------------------------------------

export interface KitScreenValidationContext {
  kit: KitManifest;
  copy: Record<string, string>;
  copyRules: DesignSystem["copyRules"];
}

export function validateKitScreens(
  dsOrScreens: DesignSystem | DesignSystem["screens"],
  kitOrCtx: KitManifest | KitScreenValidationContext,
): ValidationIssue[] {
  let screens: DesignSystem["screens"];
  let ctx: KitScreenValidationContext;
  if (dsOrScreens && "screens" in (dsOrScreens as DesignSystem) && typeof (dsOrScreens as DesignSystem).metadata !== "undefined") {
    const ds = dsOrScreens as DesignSystem;
    screens = ds.screens;
    const kit = "schemaVersion" in kitOrCtx ? (kitOrCtx as KitManifest) : (kitOrCtx as KitScreenValidationContext).kit;
    ctx = { kit, copy: ds.copy ?? {}, copyRules: ds.copyRules };
  } else {
    screens = dsOrScreens as DesignSystem["screens"];
    ctx = kitOrCtx as KitScreenValidationContext;
  }
  return _validateKitScreens(screens, ctx);
}

function _validateKitScreens(
  screens: DesignSystem["screens"],
  ctx: KitScreenValidationContext,
): ValidationIssue[] {
  if (!screens) return [];
  const issues: ValidationIssue[] = [];
  const compMap = new Map<string, KitComponent>(ctx.kit.components.map((c) => [c.name, c]));

  for (const [screenName, spec] of Object.entries(screens)) {
    const basePath = `screens.${screenName}`;
    issues.push(...validateSingleScreen(screenName, spec, basePath, compMap, ctx));
  }
  return issues;
}

function validateSingleScreen(
  screenName: string,
  spec: KitScreenSpec,
  basePath: string,
  compMap: Map<string, KitComponent>,
  ctx: KitScreenValidationContext,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const compNames = [...compMap.keys()];

  // ---------------------------------------------------------------------------
  // Rail 6a: collect all actions used in element trees
  // ---------------------------------------------------------------------------
  const usedActions = new Set<string>();
  const declaredActions = new Set(Object.keys(spec.actions));

  for (const [stateName, state] of Object.entries(spec.states)) {
    const statePath = `${basePath}.states.${stateName}`;
    issues.push(
      ...validateElement(
        state.root,
        `${statePath}.root`,
        spec,
        compMap,
        compNames,
        ctx,
        usedActions,
        false, // not inside each
        null,  // no row fields
      ),
    );
  }

  // Rail 6b: every declared action must be used
  for (const action of declaredActions) {
    if (!usedActions.has(action)) {
      issues.push({
        path: `${basePath}.actions.${action}`,
        message: `Action '${action}' is declared but not used by any state element. Remove it or add a button/callback using it.`,
      });
    }
  }

  // Rail 6c: every used action must be declared
  for (const action of usedActions) {
    if (!declaredActions.has(action)) {
      issues.push({
        path: `${basePath}`,
        message: `Action '${action}' is used in elements but not declared in actions. Declare it or change the element.`,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Rail 7: scenarios
  // ---------------------------------------------------------------------------
  const stateNames = new Set(Object.keys(spec.states));
  const statesCovered = new Set<string>();

  for (const [scenarioName, scenario] of Object.entries(spec.scenarios)) {
    const scenPath = `${basePath}.scenarios.${scenarioName}`;

    if (!stateNames.has(scenario.state)) {
      issues.push({
        path: `${scenPath}.state`,
        message: `Scenario '${scenarioName}' references state '${scenario.state}' which does not exist. Known states: ${[...stateNames].join(", ")}.`,
      });
    } else {
      statesCovered.add(scenario.state);
    }

    // Bug fix 4: extra fields in scenario.model not in spec.model should be rejected
    for (const field of Object.keys(scenario.model)) {
      if (!(field in spec.model)) {
        issues.push({
          path: `${scenPath}.model.${field}`,
          message: `Scenario '${scenarioName}' has unexpected field '${field}' which is not declared in the screen model. Remove it or add it to model.`,
        });
      }
    }

    // Check all model fields are provided with correct types
    for (const [field, fieldType] of Object.entries(spec.model)) {
      if (!(field in scenario.model)) {
        issues.push({
          path: `${scenPath}.model.${field}`,
          message: `Scenario '${scenarioName}' is missing model field '${field}'.`,
        });
        continue;
      }
      const val = scenario.model[field];
      const fieldPath = `${scenPath}.model.${field}`;
      if (typeof fieldType === "object" && "list" in fieldType) {
        validateScenarioRows(field, val, fieldType.list, fieldPath, issues);
      } else if (fieldType === "string[]") {
        if (!Array.isArray(val)) {
          issues.push({ path: fieldPath, message: `Field '${field}' expects an array of text, got ${typeof val}. Example: ["One", "Two"], or [] for none.` });
        } else {
          val.forEach((entry, i) => {
            if (typeof entry !== "string") {
              issues.push({ path: `${fieldPath}[${i}]`, message: `Field '${field}' expects text, got ${typeof entry}.` });
            }
          });
        }
      } else {
        const expected = fieldType as string;
        const actual = Array.isArray(val) ? "array" : typeof val;
        if (expected !== actual) {
          issues.push({
            path: `${scenPath}.model.${field}`,
            message: `Field '${field}' expects ${expected}, got ${actual}.`,
          });
        }
      }
    }
  }

  // Every state must have at least one scenario
  for (const stateName of stateNames) {
    if (!statesCovered.has(stateName)) {
      issues.push({
        path: `${basePath}.states.${stateName}`,
        message: `State '${stateName}' has no scenario. Add a scenario with state: "${stateName}".`,
      });
    }
  }

  return issues;
}

function validateElement(
  el: KitScreenElement,
  path: string,
  spec: KitScreenSpec,
  compMap: Map<string, KitComponent>,
  compNames: string[],
  ctx: KitScreenValidationContext,
  usedActions: Set<string>,
  insideEach: boolean,
  rowFields: Record<string, string> | null,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  // Rail 1: component exists
  const comp = compMap.get(el.c);
  if (!comp) {
    const close = closestNames(el.c, compNames);
    issues.push({
      path: `${path}.c`,
      message: `Unknown kit component '${el.c}'. Close matches: ${close.join(", ")}.`,
    });
    return issues; // Can't check props without the component
  }

  const propMap = new Map<string, KitProp>(comp.props.map((p) => [p.name, p]));

  // Children may satisfy only the component's actual node slot.
  const hasChildrenProp = comp.props.some((p) => p.name === "children");
  if (!hasChildrenProp && (el.children?.length ?? 0) > 0) {
    issues.push({
      path: `${path}.children`,
      message: `'${el.c}' has no 'children' prop but children were supplied. Remove children or add a 'children' prop to the kit component.`,
    });
  }

  // Rail 2: required props present
  for (const kitProp of comp.props) {
    // A `node` prop named 'children' is satisfied by the element's children array.
    const satisfiedByChildren =
      kitProp.prop.kind === "node" && kitProp.name === "children" && (el.children?.length ?? 0) > 0;
    if (kitProp.required && !satisfiedByChildren && !(kitProp.name in (el.props ?? {}))) {
      issues.push({
        path: `${path}.props.${kitProp.name}`,
        message: `Required prop '${kitProp.name}' is missing on '${el.c}'.`,
      });
    }
  }

  // Rail 2: props exist on component; rail 3: types correct
  for (const [propName, propVal] of Object.entries(el.props ?? {})) {
    const kitProp = propMap.get(propName);
    if (!kitProp) {
      const known = comp.props.map((p) => p.name);
      const close = closestNames(propName, known);
      issues.push({
        path: `${path}.props.${propName}`,
        message: `'${el.c}' has no prop '${propName}'. Close matches: ${close.join(", ")}.`,
      });
      continue;
    }

    // Rail 3: style props rejected
    if (kitProp.prop.kind === "style") {
      issues.push({
        path: `${path}.props.${propName}`,
        message: `Prop '${propName}' on '${el.c}' is a style prop. Design never writes raw styles; use a token or design-system variant instead.`,
      });
      continue;
    }

    issues.push(
      ...validatePropValue(
        propVal,
        `${path}.props.${propName}`,
        propName,
        kitProp,
        spec,
        compMap,
        compNames,
        ctx,
        usedActions,
        insideEach,
        rowFields,
      ),
    );
  }

  // Recurse into children
  for (const [i, child] of (el.children ?? []).entries()) {
    issues.push(
      ...validateElement(
        child,
        `${path}.children.${i}`,
        spec,
        compMap,
        compNames,
        ctx,
        usedActions,
        insideEach,
        rowFields,
      ),
    );
  }

  return issues;
}

function validatePropValue(
  val: KitScreenPropValue,
  path: string,
  propName: string,
  kitProp: KitProp,
  spec: KitScreenSpec,
  compMap: Map<string, KitComponent>,
  compNames: string[],
  ctx: KitScreenValidationContext,
  usedActions: Set<string>,
  insideEach: boolean,
  rowFields: Record<string, string> | null,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const kind = kitProp.prop.kind;

  // Handle each
  if (typeof val === "object" && val !== null && !Array.isArray(val) && "each" in val) {
    // Bug fix 3a: each produces element[], only valid on node props
    if (kind !== "node") {
      issues.push({
        path,
        message: `Prop '${propName}' on '${kitProp.name}' is kind '${kind}', but 'each' produces elements. Use 'each' only on node props.`,
      });
    }
    // Rail 4: each field must be in model and be a list field
    const eachField = val.each;
    const modelField = spec.model[eachField];
    if (!modelField) {
      issues.push({
        path: `${path}`,
        message: `'each' references field '${eachField}' which is not in the screen model.`,
      });
    } else if (typeof modelField !== "object" || !("list" in modelField)) {
      issues.push({
        path: `${path}`,
        message: `'each' field '${eachField}' must be a list field ({ list: {...} }), got '${JSON.stringify(modelField)}'.`,
      });
    } else {
      // Validate the inner element with row fields
      const fields = modelField.list as Record<string, string>;
      issues.push(
        ...validateElement(val.as, `${path}.as`, spec, compMap, compNames, ctx, usedActions, true, fields),
      );
    }
    return issues;
  }

  // Handle item
  if (typeof val === "object" && val !== null && !Array.isArray(val) && "item" in val) {
    // Item values keep the declared row-field type, not always string.
    if (kind === "callback" || kind === "style") {
      issues.push({
        path,
        message: `Prop '${propName}' is kind '${kind}' and cannot receive an 'item' row field. Use an action for callbacks or a design-system variant for styles.`,
      });
    } else if (rowFields && val.item in rowFields) {
      const fieldType = rowFields[val.item];
      const incompatible =
        (kind === "string" || kind === "number" || kind === "boolean")
          ? kind !== fieldType
          : kitProp.prop.kind === "enum" && !kitProp.prop.values.some((v) => typeof v === fieldType);
      if (incompatible) {
        issues.push({ path, message: `Prop '${propName}' expects ${kind}, but row field '${val.item}' is '${fieldType}'. Use a matching row field or change the prop.` });
      }
    }
    // Rail 4: item only inside each; names a row field
    if (!insideEach) {
      issues.push({
        path,
        message: `'item' is only valid inside an 'each'. Move this inside an each element.`,
      });
    } else if (rowFields && !(val.item in rowFields)) {
      issues.push({
        path,
        message: `'item.${val.item}' is not a field in the row. Known row fields: ${Object.keys(rowFields).join(", ")}.`,
      });
    }
    return issues;
  }

  // Handle action
  if (typeof val === "object" && val !== null && !Array.isArray(val) && "action" in val) {
    if (kind !== "callback") {
      issues.push({
        path,
        message: `Prop '${propName}' on '${kitProp.name}' is not a callback (kind=${kind}). Actions can only be used on callback props.`,
      });
    } else {
      usedActions.add(val.action);
    }
    return issues;
  }

  // Handle bind
  if (typeof val === "object" && val !== null && !Array.isArray(val) && "bind" in val) {
    // Rail 4: bind names a model field
    const field = val.bind;
    const modelField = spec.model[field];
    if (!modelField) {
      issues.push({
        path,
        message: `'bind.${field}' is not in the screen model. Known fields: ${Object.keys(spec.model).join(", ")}.`,
      });
    } else {
      // Rail 3: type compatibility
      const fieldTypeName = typeof modelField === "string" ? modelField : "list";
      if (kind === "callback" || kind === "style" || kind === "other") {
        issues.push({ path, message: `bind cannot be used on a ${kind} prop.` });
      } else if (kind === "enum" || kind === "node") {
        // Acceptable
      } else if (kind === "string" && fieldTypeName !== "string" && fieldTypeName !== "string[]") {
        issues.push({ path, message: `Prop '${propName}' expects a string, but model field '${field}' is '${fieldTypeName}'.` });
      } else if (kind === "number" && fieldTypeName !== "number") {
        issues.push({ path, message: `Prop '${propName}' expects a number, but model field '${field}' is '${fieldTypeName}'.` });
      } else if (kind === "boolean" && fieldTypeName !== "boolean") {
        issues.push({ path, message: `Prop '${propName}' expects a boolean, but model field '${field}' is '${fieldTypeName}'.` });
      }
    }
    return issues;
  }

  // Handle copy
  if (typeof val === "object" && val !== null && !Array.isArray(val) && "copy" in val) {
    // Bug fix 3c: copy produces a string; not valid on callback/boolean/number/enum/style props
    if (kind === "callback" || kind === "style" || kind === "boolean" || kind === "number" || kind === "enum") {
      issues.push({
        path,
        message: `Prop '${propName}' on '${kitProp.name}' is kind '${kind}', but 'copy' produces a string. 'copy' is only valid on string or node props.`,
      });
    }
    const copyKey = val.copy;
    const text = ctx.copy[copyKey];
    if (text === undefined) {
      issues.push({
        path,
        message: `Copy key '${copyKey}' does not exist in the copy map. Known keys: ${Object.keys(ctx.copy).join(", ")}.`,
      });
      return issues;
    }
    // Rail 5: vars match placeholders
    const placeholders = extractPlaceholders(text);
    const vars = val.vars ?? {};
    for (const ph of placeholders) {
      if (!(ph in vars)) {
        issues.push({
          path,
          message: `Copy '${copyKey}' has placeholder '{${ph}}' but no matching var. Add vars.${ph} to supply it.`,
        });
      }
    }
    for (const varName of Object.keys(vars)) {
      if (!placeholders.includes(varName)) {
        issues.push({
          path,
          message: `Copy '${copyKey}' has no placeholder '{${varName}}' but vars.${varName} is supplied. Remove it or add '{${varName}}' to the copy text.`,
        });
      } else {
        // Bug fix 5: validate that vars[varName].bind refers to an existing model field
        const bindField = vars[varName]!.bind;
        if (!(bindField in spec.model)) {
          issues.push({
            path,
            message: `Copy '${copyKey}' vars.${varName}.bind references '${bindField}' which is not in the screen model. Known fields: ${Object.keys(spec.model).join(", ")}.`,
          });
        }
      }
    }
    // Rail 5: copy rules
    if (ctx.copyRules) {
      const findings = checkCopy([{ key: copyKey, text }], ctx.copyRules as CopyRules);
      for (const finding of findings) {
        issues.push({
          path,
          message: `Copy '${copyKey}' fails rule '${finding.rule}': ${finding.message}`,
        });
      }
    }
    return issues;
  }

  // Handle node props: element or element[]
  if (kind === "node") {
    if (Array.isArray(val)) {
      for (const [i, el] of val.entries()) {
        if (typeof el === "object" && "c" in el) {
          issues.push(
            ...validateElement(el as KitScreenElement, `${path}[${i}]`, spec, compMap, compNames, ctx, usedActions, insideEach, rowFields),
          );
        }
      }
    } else if (typeof val === "object" && val !== null && "c" in val) {
      issues.push(
        ...validateElement(val as KitScreenElement, path, spec, compMap, compNames, ctx, usedActions, insideEach, rowFields),
      );
    }
    // string/number is also fine for node (rendered as text)
    return issues;
  }

  // Literal values
  if (kind === "callback") {
    issues.push({
      path,
      message: `Prop '${propName}' is a callback. Use act("ACTION") to wire an action, not a literal value.`,
    });
    return issues;
  }

  if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") {
    // Rail 3: type check for literals
    if (kind === "enum") {
      const allowed = (kitProp.prop as { kind: "enum"; values: (string | number)[] }).values;
      if (!allowed.includes(val as string | number)) {
        issues.push({
          path,
          message: `'${propName}' must be one of: ${allowed.map(String).join(", ")}. Got: ${JSON.stringify(val)}.`,
        });
      }
    } else if (kind === "string" && typeof val !== "string") {
      issues.push({ path, message: `Prop '${propName}' expects a string, got ${typeof val}.` });
    } else if (kind === "number" && typeof val !== "number") {
      issues.push({ path, message: `Prop '${propName}' expects a number, got ${typeof val}.` });
    } else if (kind === "boolean" && typeof val !== "boolean") {
      issues.push({ path, message: `Prop '${propName}' expects a boolean, got ${typeof val}.` });
    }
    return issues;
  }

  return issues;
}

/** Check all copy entries in the design system against copyRules (for ds check). */
export function validateCopyRules(
  copy: Record<string, string>,
  copyRules: DesignSystem["copyRules"],
): ValidationIssue[] {
  if (!copyRules) return [];
  const entries = Object.entries(copy).map(([key, text]) => ({ key, text }));
  const findings = checkCopy(entries, copyRules as CopyRules);
  return findings.map((f) => ({
    path: `copy.${f.key}`,
    message: `${f.rule}: ${f.message}`,
  }));
}
