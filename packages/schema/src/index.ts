import { z } from "zod";

/**
 * Canonical design-system source model.
 *
 * The source of truth is a single JSON document that designers (usually via an
 * LLM) edit directly. The compiler turns a valid document into a React Native
 * package built on `@expo/ui`.
 *
 * Naming rules are strict so generated code is predictable:
 * - token names are camelCase: `accent`, `surfaceRaised`
 * - component names are PascalCase: `Button`, `BodyText`
 * - variant/role names are camelCase: `primary`, `destructive`
 */

export const tokenNameSchema = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]*$/, "Use a camelCase token name, like 'surfaceRaised'.");

export const componentNameSchema = z
  .string()
  .regex(/^[A-Z][A-Za-z0-9]*$/, "Use a PascalCase component name, like 'Button'.");

export const variantNameSchema = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]*$/, "Use a camelCase variant name, like 'primary'.");

export const hexColorSchema = z
  .string()
  .regex(
    /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/,
    "Use a hex color like '#4F46E5' or '#4F46E5CC'.",
  );

/**
 * A semantic color with light and dark values. When `dark` is omitted the
 * light value is used for both schemes.
 */
export const colorTokenSchema = z.object({
  name: tokenNameSchema,
  light: hexColorSchema,
  dark: hexColorSchema.optional(),
  description: z.string().optional(),
});

/** A numeric scale token, used for spacing and radius, in density-independent pixels. */
export const scaleTokenSchema = z.object({
  name: tokenNameSchema,
  value: z.number().min(0),
  description: z.string().optional(),
});

export const fontWeightSchema = z.enum([
  "100",
  "200",
  "300",
  "400",
  "500",
  "600",
  "700",
  "800",
  "900",
]);

export const typographyTokenSchema = z.object({
  name: tokenNameSchema,
  fontSize: z.number().positive(),
  fontWeight: fontWeightSchema,
  lineHeight: z.number().positive().optional(),
  letterSpacing: z.number().optional(),
  fontFamily: z.string().min(1).optional(),
  description: z.string().optional(),
});

export const textAlignSchema = z.enum(["left", "center", "right"]);

/**
 * Button variant. `kind` maps 1:1 to the `@expo/ui` Button variant:
 * filled, outlined, or text (borderless).
 * All other fields are token references.
 */
export const buttonVariantSchema = z.object({
  kind: z.enum(["filled", "outlined", "text"]),
  background: tokenNameSchema.optional(),
  foreground: tokenNameSchema.optional(),
  typography: tokenNameSchema.optional(),
  radius: tokenNameSchema.optional(),
  paddingHorizontal: tokenNameSchema.optional(),
  paddingVertical: tokenNameSchema.optional(),
  borderColor: tokenNameSchema.optional(),
  borderWidth: z.number().min(0).optional(),
  description: z.string().optional(),
});

export const buttonComponentSchema = z.object({
  archetype: z.literal("button"),
  name: componentNameSchema,
  description: z.string().optional(),
  defaultVariant: variantNameSchema,
  variants: z.record(variantNameSchema, buttonVariantSchema),
});

/** Text role. `typography` is required; `color` falls back to the platform default. */
export const textRoleSchema = z.object({
  typography: tokenNameSchema,
  color: tokenNameSchema.optional(),
  textAlign: textAlignSchema.optional(),
  description: z.string().optional(),
});

export const textComponentSchema = z.object({
  archetype: z.literal("text"),
  name: componentNameSchema,
  description: z.string().optional(),
  defaultRole: variantNameSchema,
  roles: z.record(variantNameSchema, textRoleSchema),
});

/**
 * Surface variant: a themed container (card, section, banner) rendered as a
 * plain React Native view so any children compose inside it.
 */
export const surfaceVariantSchema = z.object({
  background: tokenNameSchema.optional(),
  radius: tokenNameSchema.optional(),
  padding: tokenNameSchema.optional(),
  gap: tokenNameSchema.optional(),
  borderColor: tokenNameSchema.optional(),
  borderWidth: z.number().min(0).optional(),
  /** Stack children vertically (default) or lay them out side by side. */
  direction: z.enum(["column", "row"]).optional(),
  description: z.string().optional(),
});

export const surfaceComponentSchema = z.object({
  archetype: z.literal("surface"),
  name: componentNameSchema,
  description: z.string().optional(),
  defaultVariant: variantNameSchema,
  variants: z.record(variantNameSchema, surfaceVariantSchema),
});

/**
 * List row style: the two-column row every data list is made of. Left side
 * stacks title over an optional subtitle; the right side stacks a value over
 * an optional delta, which is tinted by tone (pos/neg/neutral).
 */
export const listRowStyleSchema = z.object({
  titleTypography: tokenNameSchema,
  titleColor: tokenNameSchema.optional(),
  subtitleTypography: tokenNameSchema.optional(),
  subtitleColor: tokenNameSchema.optional(),
  valueTypography: tokenNameSchema.optional(),
  valueColor: tokenNameSchema.optional(),
  deltaTypography: tokenNameSchema.optional(),
  posColor: tokenNameSchema.optional(),
  negColor: tokenNameSchema.optional(),
  paddingVertical: tokenNameSchema.optional(),
  gap: tokenNameSchema.optional(),
  separatorColor: tokenNameSchema.optional(),
});

export const listRowComponentSchema = z.object({
  archetype: z.literal("listRow"),
  name: componentNameSchema,
  description: z.string().optional(),
  style: listRowStyleSchema,
});

/**
 * Field style: the amount-entry visual every ticket and funding screen is
 * built around. A small label, a large value (or dimmed placeholder when
 * empty), and a hint line, on an optional surface.
 */
export const fieldStyleSchema = z.object({
  labelTypography: tokenNameSchema.optional(),
  labelColor: tokenNameSchema.optional(),
  valueTypography: tokenNameSchema,
  valueColor: tokenNameSchema.optional(),
  placeholderColor: tokenNameSchema.optional(),
  hintTypography: tokenNameSchema.optional(),
  hintColor: tokenNameSchema.optional(),
  background: tokenNameSchema.optional(),
  radius: tokenNameSchema.optional(),
  padding: tokenNameSchema.optional(),
  gap: tokenNameSchema.optional(),
});

export const fieldComponentSchema = z.object({
  archetype: z.literal("field"),
  name: componentNameSchema,
  description: z.string().optional(),
  style: fieldStyleSchema,
});

/**
 * Toggle row style: a listRow-shaped row whose right side is a switch. The
 * wireframe form is static (on/off); the generated component exposes
 * `value`/`onChange` so real apps wire it to state.
 */
export const toggleRowStyleSchema = z.object({
  titleTypography: tokenNameSchema,
  titleColor: tokenNameSchema.optional(),
  subtitleTypography: tokenNameSchema.optional(),
  subtitleColor: tokenNameSchema.optional(),
  onColor: tokenNameSchema,
  offColor: tokenNameSchema,
  knobColor: tokenNameSchema,
  paddingVertical: tokenNameSchema.optional(),
  gap: tokenNameSchema.optional(),
  separatorColor: tokenNameSchema.optional(),
});

export const toggleRowComponentSchema = z.object({
  archetype: z.literal("toggleRow"),
  name: componentNameSchema,
  description: z.string().optional(),
  style: toggleRowStyleSchema,
});

/**
 * State view style: the centered empty/error/success block every list and
 * outcome screen needs (glyph stand-in, title, description, below content).
 */
export const stateViewStyleSchema = z.object({
  titleTypography: tokenNameSchema,
  titleColor: tokenNameSchema.optional(),
  descriptionTypography: tokenNameSchema.optional(),
  descriptionColor: tokenNameSchema.optional(),
  glyphBackground: tokenNameSchema.optional(),
  glyphColor: tokenNameSchema.optional(),
  gap: tokenNameSchema.optional(),
  paddingVertical: tokenNameSchema.optional(),
});

export const stateViewComponentSchema = z.object({
  archetype: z.literal("stateView"),
  name: componentNameSchema,
  description: z.string().optional(),
  style: stateViewStyleSchema,
});

/**
 * Input style: a real text input (label, editable value, helper or error
 * line). The generated component wraps RN TextInput; wireframes show it
 * statically, apps bind value/onChangeText.
 */
export const inputStyleSchema = z.object({
  labelTypography: tokenNameSchema.optional(),
  labelColor: tokenNameSchema.optional(),
  valueTypography: tokenNameSchema,
  valueColor: tokenNameSchema.optional(),
  placeholderColor: tokenNameSchema.optional(),
  helperTypography: tokenNameSchema.optional(),
  helperColor: tokenNameSchema.optional(),
  errorColor: tokenNameSchema.optional(),
  background: tokenNameSchema.optional(),
  borderColor: tokenNameSchema.optional(),
  focusBorderColor: tokenNameSchema.optional(),
  radius: tokenNameSchema.optional(),
  padding: tokenNameSchema.optional(),
  gap: tokenNameSchema.optional(),
});

export const inputComponentSchema = z.object({
  archetype: z.literal("input"),
  name: componentNameSchema,
  description: z.string().optional(),
  style: inputStyleSchema,
});

/**
 * Segmented control style: a row of mutually exclusive options. Wireframes
 * pass static options + selected; apps bind value/onChange.
 */
export const segmentedStyleSchema = z.object({
  typography: tokenNameSchema,
  color: tokenNameSchema.optional(),
  selectedColor: tokenNameSchema.optional(),
  background: tokenNameSchema.optional(),
  selectedBackground: tokenNameSchema,
  radius: tokenNameSchema.optional(),
  padding: tokenNameSchema.optional(),
  gap: tokenNameSchema.optional(),
});

export const segmentedComponentSchema = z.object({
  archetype: z.literal("segmented"),
  name: componentNameSchema,
  description: z.string().optional(),
  style: segmentedStyleSchema,
});

/**
 * Banner style: an inline notice/callout strip (tinted, with optional glyph,
 * title, and body). Per-tone overrides let the same component render
 * different palettes for info, warning, error, success, etc.
 */
export const bannerToneOverrideSchema = z.object({
  background: tokenNameSchema.optional(),
  titleColor: tokenNameSchema.optional(),
  bodyColor: tokenNameSchema.optional(),
  borderColor: tokenNameSchema.optional(),
  glyphColor: tokenNameSchema.optional(),
});

export const bannerStyleSchema = z.object({
  titleTypography: tokenNameSchema,
  titleColor: tokenNameSchema,
  bodyTypography: tokenNameSchema.optional(),
  bodyColor: tokenNameSchema.optional(),
  background: tokenNameSchema,
  borderColor: tokenNameSchema.optional(),
  borderWidth: z.number().min(0).optional(),
  radius: tokenNameSchema.optional(),
  padding: tokenNameSchema,
  gap: tokenNameSchema,
  glyphColor: tokenNameSchema.optional(),
  tones: z.record(tokenNameSchema, bannerToneOverrideSchema).optional(),
});

export const bannerComponentSchema = z.object({
  archetype: z.literal("banner"),
  name: componentNameSchema,
  description: z.string().optional(),
  style: bannerStyleSchema,
});

/**
 * Sheet style: a bottom sheet / modal container. The generated component is
 * an RN Modal with a dimmed scrim and a bottom-anchored card: optional drag
 * handle, optional title row with a close affordance, then children. Apps
 * control it with visible/onClose; wireframe screens marked
 * presentation: "sheet" render inside it automatically.
 */
export const sheetStyleSchema = z.object({
  background: tokenNameSchema,
  scrimColor: tokenNameSchema.optional(),
  handleColor: tokenNameSchema.optional(),
  titleTypography: tokenNameSchema.optional(),
  titleColor: tokenNameSchema.optional(),
  radius: tokenNameSchema.optional(),
  padding: tokenNameSchema,
  gap: tokenNameSchema.optional(),
});

export const sheetComponentSchema = z.object({
  archetype: z.literal("sheet"),
  name: componentNameSchema,
  description: z.string().optional(),
  style: sheetStyleSchema,
});

/**
 * Chart style: a dependency-free bar-sparkline for price/value history.
 * Renders a row of bars scaled to the data range, with optional baseline
 * and pos/neg tinting. Wireframes pass literal data; apps bind real series.
 */
export const chartStyleSchema = z.object({
  lineColor: tokenNameSchema,
  posColor: tokenNameSchema.optional(),
  negColor: tokenNameSchema.optional(),
  baselineColor: tokenNameSchema.optional(),
  background: tokenNameSchema.optional(),
  radius: tokenNameSchema.optional(),
  padding: tokenNameSchema.optional(),
  height: z.number().int().positive().default(64),
});

export const chartComponentSchema = z.object({
  archetype: z.literal("chart"),
  name: componentNameSchema,
  description: z.string().optional(),
  style: chartStyleSchema,
});

/**
 * Custom component: the escape hatch for hand-rolled components the
 * archetypes cannot express (keypads, candle charts, gesture surfaces,
 * virtualized lists). The design doc declares the component's name, intent,
 * and prop contract; the generated package emits a typed stub that renders a
 * labeled placeholder until the app injects a real implementation through
 * CustomComponentsProvider. Design still owns where it appears; engineering
 * owns how it works.
 */
export const customPropTypeSchema = z.enum([
  "string",
  "number",
  "boolean",
  "string[]",
  "number[]",
  // Event callbacks. Wireframes cannot pass these (props are literals);
  // apps wire them when injecting the implementation's host screen.
  "event",
  "eventString",
  "eventNumber",
]);

export const customComponentSchema = z.object({
  archetype: z.literal("custom"),
  name: componentNameSchema,
  description: z.string().optional(),
  /** Prop contract: name -> primitive type. Event props use onEvent. */
  props: z.record(z.string().regex(/^[a-z][a-zA-Z0-9]*$/, "Prop names are camelCase."), customPropTypeSchema).default({}),
  /** Placeholder height in dp for wireframes and the gallery. */
  placeholderHeight: z.number().int().positive().default(120),
});

export const componentDefinitionSchema = z.discriminatedUnion("archetype", [
  buttonComponentSchema,
  textComponentSchema,
  surfaceComponentSchema,
  listRowComponentSchema,
  fieldComponentSchema,
  toggleRowComponentSchema,
  stateViewComponentSchema,
  inputComponentSchema,
  segmentedComponentSchema,
  bannerComponentSchema,
  sheetComponentSchema,
  chartComponentSchema,
  customComponentSchema,
]);

// ---------------------------------------------------------------------------
// Wireframe flows (XState statecharts)
// ---------------------------------------------------------------------------

export const eventNameSchema = z
  .string()
  .regex(/^[A-Z][A-Z0-9_]*$/, "Use a SCREAMING_SNAKE event name, like 'CONFIRM_DELETE'.");

export const screenNameSchema = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]*$/, "Use a camelCase screen name, like 'confirmDelete'.");

/** A text element rendered with a text-archetype component. */
export const flowTextElementSchema = z.object({
  kind: z.literal("text"),
  component: componentNameSchema,
  role: variantNameSchema.optional(),
  text: z.string().min(1),
});

/**
 * A button element rendered with a button-archetype component. Pressing it
 * sends `event` to the flow's state machine.
 */
export const flowButtonElementSchema = z.object({
  kind: z.literal("button"),
  component: componentNameSchema,
  variant: variantNameSchema.optional(),
  label: z.string().min(1),
  event: eventNameSchema,
});

/**
 * A data row rendered with a listRow-archetype component: title/subtitle on
 * the left, value/delta on the right. With `event` set the row is pressable
 * and sends that event to the flow's machine.
 */
export const flowRowElementSchema = z.object({
  kind: z.literal("row"),
  component: componentNameSchema,
  title: z.string().min(1),
  subtitle: z.string().optional(),
  value: z.string().optional(),
  delta: z.string().optional(),
  deltaTone: z.enum(["pos", "neg", "neutral"]).optional(),
  event: eventNameSchema.optional(),
});

/**
 * An amount-entry visual rendered with a field-archetype component. Wireframe
 * fields are static: `value` shows a filled state, `placeholder` an empty one.
 */
export const flowFieldElementSchema = z.object({
  kind: z.literal("field"),
  component: componentNameSchema,
  label: z.string().optional(),
  value: z.string().optional(),
  placeholder: z.string().optional(),
  hint: z.string().optional(),
});

/** A toggle row in a wireframe: static on/off. */
export const flowToggleElementSchema = z.object({
  kind: z.literal("toggle"),
  component: componentNameSchema,
  title: z.string().min(1),
  subtitle: z.string().optional(),
  on: z.boolean().optional(),
});

/** An inline notice/callout banner in a wireframe (static, no events). */
export const flowBannerElementSchema = z.object({
  kind: z.literal("banner"),
  component: componentNameSchema,
  tone: tokenNameSchema.optional(),
  glyph: z.string().optional(),
  title: z.string().min(1),
  body: z.string().optional(),
});

/** A centered empty/error/success block in a wireframe. */
export const flowStateElementSchema = z.object({
  kind: z.literal("state"),
  component: componentNameSchema,
  glyph: z.string().optional(),
  title: z.string().min(1),
  description: z.string().optional(),
});

/** A real input in a wireframe: static value/placeholder, optional error. */
export const flowInputElementSchema = z.object({
  kind: z.literal("input"),
  component: componentNameSchema,
  label: z.string().optional(),
  value: z.string().optional(),
  placeholder: z.string().optional(),
  helper: z.string().optional(),
  /** Static error copy for wireframes. */
  error: z.string().optional(),
  /**
   * Context slot this input is bound to (camelCase). When set the compiler
   * generates an UPDATE_{BIND} machine event that keeps the slot in sync,
   * sanitises the value (pattern + maxLength), and auto-raises submitEvent
   * when the pattern fully matches.
   */
  bind: tokenNameSchema.optional(),
  /** JS regex character-class body used to strip non-matching chars (e.g. '0-9'). */
  pattern: z.string().optional(),
  /** Maximum number of characters allowed. */
  maxLength: z.number().int().positive().optional(),
  /** Event to raise automatically once the full pattern matches. */
  submitEvent: eventNameSchema.optional(),
  /**
   * Numeric range check for a bound input, run when `validateOn` is sent.
   * Out of range keeps the screen and sets context.error to "tooLow" or
   * "tooHigh" (design banners for those codes in screen.errors); in range
   * takes the transition. No service involved.
   */
  min: z.number().optional(),
  max: z.number().optional(),
  /** The screen event that runs the min/max check before transitioning. */
  validateOn: eventNameSchema.optional(),
});

/** A segmented control in a wireframe: static options, one selected. */
export const flowSegmentedElementSchema = z.object({
  kind: z.literal("segmented"),
  component: componentNameSchema,
  options: z.array(z.string().min(1)).min(2),
  selected: z.string().min(1),
  /**
   * Context slot this segmented control is bound to (camelCase scalar slot).
   * When set the compiler generates an UPDATE_{BIND} machine event that keeps
   * the slot in sync with the selected option. The slot's initial value must
   * be one of `options`.
   */
  bind: tokenNameSchema.optional(),
});

/** A sparkline chart in a wireframe: literal data points. */
export const flowChartElementSchema = z.object({
  kind: z.literal("chart"),
  component: componentNameSchema,
  data: z.array(z.number()).min(2),
  /** Tints bars above/below the first point when the style defines pos/neg. */
  tinted: z.boolean().optional(),
});

/**
 * A dynamic list of rows loaded from a list context slot. Each item is
 * `Record<string, string>`; `title`, `subtitle`, and `value` interpolate
 * item fields with `{fieldName}` (e.g. `"{symbol} - {amount}"`). When
 * `event` is set, tapping a row sends `{ type: EVENT, id: item.id }` and
 * the machine assigns `context.selected = item.id`. The `empty` text is
 * shown when the list is empty.
 */
export const flowListElementSchema = z.object({
  kind: z.literal("list"),
  component: componentNameSchema,
  /** Name of the list context slot (`{ list: true }`) to render. */
  items: tokenNameSchema,
  /** Row title; `{fieldName}` interpolates the item's field. */
  title: z.string().min(1),
  /** Row subtitle; `{fieldName}` interpolates the item's field. */
  subtitle: z.string().optional(),
  /** Right-side value; `{fieldName}` interpolates the item's field. */
  value: z.string().optional(),
  /** When set, tapping a row sends this event with the item's id. */
  event: eventNameSchema.optional(),
  /** Text shown when the list slot is empty. */
  empty: z.string().min(1),
});

/**
 * A custom (hand-rolled) component in a wireframe. Props must be literals
 * matching the component's declared prop contract; the player renders the
 * generated placeholder unless the app injected an implementation.
 */
export const flowCustomElementSchema = z.object({
  kind: z.literal("custom"),
  component: componentNameSchema,
  props: z
    .record(
      z.string(),
      z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.array(z.number())]),
    )
    .default({}),
});

/** A container element rendered with a surface-archetype component. */
export const flowSurfaceElementSchema = z.object({
  kind: z.literal("surface"),
  component: componentNameSchema,
  variant: variantNameSchema.optional(),
  children: z
    .array(
      z.discriminatedUnion("kind", [
        flowTextElementSchema,
        flowButtonElementSchema,
        flowRowElementSchema,
        flowFieldElementSchema,
        flowToggleElementSchema,
        flowStateElementSchema,
        flowInputElementSchema,
        flowSegmentedElementSchema,
        flowBannerElementSchema,
        flowChartElementSchema,
        flowCustomElementSchema,
        flowListElementSchema,
      ]),
    )
    .min(1),
});

export const flowElementSchema = z.discriminatedUnion("kind", [
  flowTextElementSchema,
  flowButtonElementSchema,
  flowRowElementSchema,
  flowFieldElementSchema,
  flowToggleElementSchema,
  flowStateElementSchema,
  flowInputElementSchema,
  flowSegmentedElementSchema,
  flowBannerElementSchema,
  flowChartElementSchema,
  flowCustomElementSchema,
  flowListElementSchema,
  flowSurfaceElementSchema,
]);

/**
 * An async task a screen invokes. `service` names the actor; `onDone` is the
 * target when it resolves; `onError` maps error codes to targets (a `default`
 * key is required as the catch-all). Task screens may also carry `on` (e.g.
 * CANCEL) and elements (spinner layout) but may NOT have bound inputs.
 */
export const flowTaskSchema = z.object({
  service: tokenNameSchema,
  /**
   * When set, the resolved value of the service Promise is assigned to this
   * list context slot on success. The slot must be declared as
   * `{ list: true }` in flow.context. The service's return type becomes
   * `Promise<Array<Record<string, string>>>` instead of `Promise<void>`.
   */
  result: tokenNameSchema.optional(),
  onDone: screenNameSchema,
  onError: z
    .record(tokenNameSchema, screenNameSchema)
    .refine((m) => m["default"] !== undefined, {
      message: "task.onError must include a 'default' key as the catch-all target.",
    }),
});

/**
 * A designed error banner entry: shown when context.error matches the key.
 * The banner component used is whichever banner-archetype component the app
 * provides; tone lets per-tone overrides apply.
 */
export const flowErrorBannerSchema = z.object({
  title: z.string().min(1),
  body: z.string().optional(),
  tone: tokenNameSchema.optional(),
});

/**
 * One screen of a wireframe flow: a vertical stack of elements plus the
 * screen's transitions (event -> target screen), which become an XState
 * state node.
 */
export const flowScreenSchema = z.object({
  description: z.string().optional(),
  /**
   * Visual elements on this screen. Required for non-task screens; a task
   * screen (which shows a spinner/loading state) may omit elements.
   */
  elements: z.array(flowElementSchema).default([]),
  on: z.record(eventNameSchema, screenNameSchema).default({}),
  /**
   * Async task this screen invokes. The screen auto-advances on resolution;
   * set `on` for cancellation etc. Task screens may NOT carry bound inputs.
   */
  task: flowTaskSchema.optional(),
  /**
   * Designed error banners keyed by error code. When context.error matches a
   * key the generated screen component renders the matching banner.
   */
  errors: z.record(tokenNameSchema, flowErrorBannerSchema).optional(),
  /**
   * How the player presents this screen. "push" (default) is a full screen;
   * "sheet" renders it as a bottom sheet over the previous screen using the
   * component named in sheetComponent (must be a sheet archetype; required
   * when presentation is "sheet").
   */
  presentation: z.enum(["push", "sheet"]).optional(),
  sheetComponent: componentNameSchema.optional(),
  /**
   * Auto-advance after a delay, for loading/processing interstitials:
   * the screen transitions to 'target' after 'delayMs' with no user input.
   * Compiles to an XState 'after' transition. Screens may have both 'on'
   * (e.g. a Cancel button) and 'after'.
   */
  after: z
    .object({
      delayMs: z.number().int().positive(),
      target: screenNameSchema,
    })
    .optional(),
});

/**
 * A wireframe flow: a statechart whose states are screens built from
 * design-system components. Compiled to an XState machine plus a playable
 * React component.
 */
export const flowSchema = z.object({
  name: componentNameSchema,
  description: z.string().optional(),
  initial: screenNameSchema,
  screens: z.record(screenNameSchema, flowScreenSchema),
  /**
   * Context slots. Scalar slots (`{ initial: string }`) are written by bound
   * inputs and read by copy interpolation. List slots (`{ list: true }`) are
   * typed `Array<Record<string, string>>` and populated by task.result. The
   * compiler also injects `error` (string | null) and `attempts`
   * (Record<string, number>) automatically, plus `selected` (string) whenever
   * any list element declares an event.
   */
  context: z
    .record(
      tokenNameSchema,
      z.union([
        z.object({ initial: z.string() }),
        z.object({ list: z.literal(true) }),
      ]),
    )
    .optional(),
});

// ---------------------------------------------------------------------------
// Kit screens
// ---------------------------------------------------------------------------

/** Model field type for a kit screen. */
export const kitScreenModelFieldSchema = z.union([
  z.enum(["string", "number", "boolean", "string[]"]),
  z.object({ list: z.record(z.string(), z.enum(["string", "number", "boolean"])) }),
]);

/** Action value type: null = void callback, string/number/boolean = typed callback. */
export const kitScreenActionValueSchema = z.union([
  z.null(),
  z.enum(["string", "number", "boolean"]),
]);

/** A prop value: literal, copy ref, bind, action, each, item, or inline element. */
// Defined with z.lazy for the recursive element reference.
export type KitScreenPropValue =
  | string
  | number
  | boolean
  | { copy: string; vars?: Record<string, { bind: string }> }
  | { bind: string }
  | { action: string; withValue?: boolean }
  | { each: string; as: KitScreenElement }
  | { item: string }
  | KitScreenElement
  | KitScreenElement[];

export type KitScreenElement = {
  c: string;
  props?: Record<string, KitScreenPropValue>;
  children?: KitScreenElement[];
};

export const kitScreenPropValueSchema: z.ZodType<KitScreenPropValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.object({
      copy: z.string().min(1),
      vars: z.record(z.string(), z.object({ bind: z.string() })).optional(),
    }),
    z.object({ bind: z.string().min(1) }),
    z.object({ action: z.string().min(1), withValue: z.boolean().optional() }),
    z.object({ each: z.string().min(1), as: kitScreenElementSchema }),
    z.object({ item: z.string().min(1) }),
    kitScreenElementSchema,
    z.array(kitScreenElementSchema),
  ]),
) as unknown as z.ZodType<KitScreenPropValue>;

export const kitScreenElementSchema: z.ZodType<KitScreenElement> = z.lazy(() =>
  z.object({
    c: componentNameSchema,
    props: z.record(z.string(), kitScreenPropValueSchema).optional(),
    children: z.array(kitScreenElementSchema).optional(),
  }),
) as unknown as z.ZodType<KitScreenElement>;

export const kitScreenStateSchema = z.object({
  root: kitScreenElementSchema,
});

const kitScreenScalarSchema = z.union([z.string(), z.number(), z.boolean()]);

export const kitScreenScenarioSchema = z.object({
  state: z.string().min(1),
  /** Example data. List fields take an array of rows, "string[]" fields an array of text. */
  model: z.record(
    z.string(),
    z.union([kitScreenScalarSchema, z.array(z.string()), z.array(z.record(z.string(), kitScreenScalarSchema))]),
  ),
});

export const kitScreenSpecSchema = z.object({
  model: z.record(z.string(), kitScreenModelFieldSchema).default({}),
  actions: z.record(
    z.string().regex(/^[A-Z][A-Z0-9_]*$/, "Action names are SCREAMING_SNAKE."),
    kitScreenActionValueSchema,
  ).default({}),
  states: z.record(z.string().min(1), kitScreenStateSchema),
  scenarios: z.record(z.string().min(1), kitScreenScenarioSchema),
});

export const packageNameSchema = z
  .string()
  .regex(
    /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/,
    "Use a valid npm package name, like '@acme/design-system'.",
  );

export const designSystemSchema = z.object({
  metadata: z.object({
    name: z.string().min(1),
    version: z.string().min(1),
    packageName: packageNameSchema.optional(),
    description: z.string().optional(),
  }),
  colors: z.array(colorTokenSchema).default([]),
  spacing: z.array(scaleTokenSchema).default([]),
  radius: z.array(scaleTokenSchema).default([]),
  typography: z.array(typographyTokenSchema).default([]),
  components: z.array(componentDefinitionSchema).default([]),
  flows: z.array(flowSchema).default([]),
  /** Path to the kit manifest JSON, relative to the source file. */
  kit: z.string().min(1).optional(),
  /** Flat copy map: dotted key => text. */
  copy: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9]*(?:\.[a-zA-Z][a-zA-Z0-9]*)*$/, "Copy keys are dotted camelCase."), z.string()).optional(),
  /** Copy style rules (from @components/copy CopyRules). */
  copyRules: z.object({
    curlyApostrophes: z.boolean().optional(),
    curlyQuotes: z.boolean().optional(),
    noEmDash: z.boolean().optional(),
    noEnDash: z.union([z.boolean(), z.object({ allowInRanges: z.boolean() })]).optional(),
    noTrailingPeriodOnOneLine: z.union([z.boolean(), z.object({ keys: z.array(z.string()) })]).optional(),
    bannedPhrases: z.array(z.object({ phrase: z.string(), reason: z.string(), caseSensitive: z.boolean().optional() })).optional(),
    maxLength: z.record(z.string(), z.number()).optional(),
  }).optional(),
  /** Kit screens: map of PascalCase screen name to screen spec. */
  screens: z.record(
    componentNameSchema,
    kitScreenSpecSchema,
  ).optional(),
});

export type ColorToken = z.infer<typeof colorTokenSchema>;
export type ScaleToken = z.infer<typeof scaleTokenSchema>;
export type TypographyToken = z.infer<typeof typographyTokenSchema>;
export type FontWeight = z.infer<typeof fontWeightSchema>;

export type ButtonVariant = z.infer<typeof buttonVariantSchema>;
export type ButtonComponent = z.infer<typeof buttonComponentSchema>;
export type TextRole = z.infer<typeof textRoleSchema>;
export type TextComponent = z.infer<typeof textComponentSchema>;
export type SurfaceVariant = z.infer<typeof surfaceVariantSchema>;
export type SurfaceComponent = z.infer<typeof surfaceComponentSchema>;
export type ListRowStyle = z.infer<typeof listRowStyleSchema>;
export type ListRowComponent = z.infer<typeof listRowComponentSchema>;
export type FieldStyle = z.infer<typeof fieldStyleSchema>;
export type FieldComponent = z.infer<typeof fieldComponentSchema>;
export type ToggleRowStyle = z.infer<typeof toggleRowStyleSchema>;
export type ToggleRowComponent = z.infer<typeof toggleRowComponentSchema>;
export type StateViewStyle = z.infer<typeof stateViewStyleSchema>;
export type StateViewComponent = z.infer<typeof stateViewComponentSchema>;
export type InputStyle = z.infer<typeof inputStyleSchema>;
export type InputComponent = z.infer<typeof inputComponentSchema>;
export type SegmentedStyle = z.infer<typeof segmentedStyleSchema>;
export type SegmentedComponent = z.infer<typeof segmentedComponentSchema>;
export type BannerToneOverride = z.infer<typeof bannerToneOverrideSchema>;
export type BannerStyle = z.infer<typeof bannerStyleSchema>;
export type BannerComponent = z.infer<typeof bannerComponentSchema>;
export type SheetComponent = z.infer<typeof sheetComponentSchema>;
export type SheetStyle = z.infer<typeof sheetStyleSchema>;
export type ChartComponent = z.infer<typeof chartComponentSchema>;
export type ChartStyle = z.infer<typeof chartStyleSchema>;
export type CustomComponent = z.infer<typeof customComponentSchema>;
export type CustomPropType = z.infer<typeof customPropTypeSchema>;
export type ComponentDefinition = z.infer<typeof componentDefinitionSchema>;

export type FlowTextElement = z.infer<typeof flowTextElementSchema>;
export type FlowButtonElement = z.infer<typeof flowButtonElementSchema>;
export type FlowRowElement = z.infer<typeof flowRowElementSchema>;
export type FlowFieldElement = z.infer<typeof flowFieldElementSchema>;
export type FlowToggleElement = z.infer<typeof flowToggleElementSchema>;
export type FlowStateElement = z.infer<typeof flowStateElementSchema>;
export type FlowInputElement = z.infer<typeof flowInputElementSchema>;
export type FlowSegmentedElement = z.infer<typeof flowSegmentedElementSchema>;
export type FlowBannerElement = z.infer<typeof flowBannerElementSchema>;
export type FlowChartElement = z.infer<typeof flowChartElementSchema>;
export type FlowCustomElement = z.infer<typeof flowCustomElementSchema>;
export type FlowListElement = z.infer<typeof flowListElementSchema>;
export type FlowSurfaceElement = z.infer<typeof flowSurfaceElementSchema>;
export type FlowElement = z.infer<typeof flowElementSchema>;
export type FlowTask = z.infer<typeof flowTaskSchema>;
export type FlowErrorBanner = z.infer<typeof flowErrorBannerSchema>;
export type FlowScreen = z.infer<typeof flowScreenSchema>;
export type Flow = z.infer<typeof flowSchema>;

export type KitScreenModelField = z.infer<typeof kitScreenModelFieldSchema>;
export type KitScreenActionValue = z.infer<typeof kitScreenActionValueSchema>;
export type KitScreenState = z.infer<typeof kitScreenStateSchema>;
export type KitScreenScenario = z.infer<typeof kitScreenScenarioSchema>;
export type KitScreenSpec = z.infer<typeof kitScreenSpecSchema>;

export type DesignSystem = z.infer<typeof designSystemSchema>;

/** Starter source used by `ds init` and tests. */
export function starterDesignSystem(): DesignSystem {
  return designSystemSchema.parse({
    metadata: {
      name: "Starter Design System",
      version: "0.1.0",
      packageName: "@starter/design-system",
      description: "A small starter design system. Edit tokens and components, then run `ds build`.",
    },
    colors: [
      { name: "accent", light: "#4F46E5", dark: "#818CF8" },
      { name: "onAccent", light: "#FFFFFF", dark: "#111122" },
      { name: "surface", light: "#FFFFFF", dark: "#17171C" },
      { name: "surfaceRaised", light: "#F4F4F6", dark: "#22222A" },
      { name: "textPrimary", light: "#17171C", dark: "#F4F4F6" },
      { name: "textSecondary", light: "#5B5B66", dark: "#A3A3B2" },
      { name: "danger", light: "#DC2626", dark: "#F87171" },
      { name: "onDanger", light: "#FFFFFF", dark: "#2A0A0A" },
      { name: "border", light: "#E2E2E8", dark: "#33333D" },
    ],
    spacing: [
      { name: "xs", value: 4 },
      { name: "sm", value: 8 },
      { name: "md", value: 16 },
      { name: "lg", value: 24 },
      { name: "xl", value: 32 },
    ],
    radius: [
      { name: "sm", value: 6 },
      { name: "md", value: 12 },
      { name: "lg", value: 20 },
      { name: "pill", value: 999 },
    ],
    typography: [
      { name: "title", fontSize: 24, fontWeight: "700", lineHeight: 30, letterSpacing: -0.4 },
      { name: "heading", fontSize: 18, fontWeight: "600", lineHeight: 24 },
      { name: "body", fontSize: 16, fontWeight: "400", lineHeight: 22 },
      { name: "caption", fontSize: 13, fontWeight: "500", lineHeight: 18 },
      { name: "label", fontSize: 16, fontWeight: "600" },
    ],
    components: [
      {
        archetype: "button",
        name: "Button",
        description: "Primary action button.",
        defaultVariant: "primary",
        variants: {
          primary: {
            kind: "filled",
            background: "accent",
            foreground: "onAccent",
            typography: "label",
            radius: "md",
            paddingHorizontal: "md",
            paddingVertical: "sm",
          },
          secondary: {
            kind: "outlined",
            foreground: "accent",
            typography: "label",
            radius: "md",
            borderColor: "border",
            borderWidth: 1,
            paddingHorizontal: "md",
            paddingVertical: "sm",
          },
          destructive: {
            kind: "filled",
            background: "danger",
            foreground: "onDanger",
            typography: "label",
            radius: "md",
            paddingHorizontal: "md",
            paddingVertical: "sm",
          },
          ghost: {
            kind: "text",
            foreground: "accent",
            typography: "label",
          },
        },
      },
      {
        archetype: "text",
        name: "AppText",
        description: "Semantic text with design-system roles.",
        defaultRole: "body",
        roles: {
          title: { typography: "title", color: "textPrimary" },
          heading: { typography: "heading", color: "textPrimary" },
          body: { typography: "body", color: "textPrimary" },
          caption: { typography: "caption", color: "textSecondary" },
        },
      },
      {
        archetype: "surface",
        name: "Card",
        description: "Raised content container.",
        defaultVariant: "raised",
        variants: {
          raised: {
            background: "surfaceRaised",
            radius: "lg",
            padding: "md",
            gap: "sm",
          },
          outlined: {
            background: "surface",
            radius: "lg",
            padding: "md",
            gap: "sm",
            borderColor: "border",
            borderWidth: 1,
          },
        },
      },
    ],
    flows: [
      {
        name: "DeleteAccount",
        description: "Confirm-before-delete wireframe for account removal.",
        initial: "settings",
        screens: {
          settings: {
            description: "Entry point with the destructive action.",
            elements: [
              { kind: "text", component: "AppText", role: "title", text: "Account" },
              {
                kind: "surface",
                component: "Card",
                variant: "outlined",
                children: [
                  { kind: "text", component: "AppText", role: "heading", text: "Danger zone" },
                  {
                    kind: "button",
                    component: "Button",
                    variant: "destructive",
                    label: "Delete account",
                    event: "DELETE",
                  },
                ],
              },
            ],
            on: { DELETE: "confirm" },
          },
          confirm: {
            description: "Explicit confirmation before the irreversible step.",
            elements: [
              { kind: "text", component: "AppText", role: "title", text: "Delete account?" },
              {
                kind: "surface",
                component: "Card",
                variant: "raised",
                children: [
                  { kind: "text", component: "AppText", role: "body", text: "This cannot be undone." },
                  { kind: "button", component: "Button", variant: "ghost", label: "Cancel", event: "CANCEL" },
                  {
                    kind: "button",
                    component: "Button",
                    variant: "destructive",
                    label: "Delete forever",
                    event: "CONFIRM",
                  },
                ],
              },
            ],
            on: { CANCEL: "settings", CONFIRM: "deleted" },
          },
          deleted: {
            description: "Terminal state with a restart affordance for the prototype.",
            elements: [
              { kind: "text", component: "AppText", role: "title", text: "Account deleted" },
              { kind: "text", component: "AppText", role: "body", text: "Your account has been deleted." },
              { kind: "button", component: "Button", variant: "primary", label: "Start over", event: "RESTART" },
            ],
            on: { RESTART: "settings" },
          },
        },
      },
    ],
  });
}
