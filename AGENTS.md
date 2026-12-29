# AGENTS.md

This repo is a shared React Native design workspace and package generator.
For independent designer sessions, start with `docs/DESIGNER.md` and
`design.config.json`. `pnpm design:doctor` checks setup, and `pnpm design`
validates, generates and watches the configured source while serving its preview.

## Designer session rules

- Work in this workspace, not the production app. Use the app's kit manifest.
- Edit the configured source and copy. Never patch generated files or add
  hand-written preview screen registries for a new screen.
- Every screen state needs a scenario with complete model data. Preserve
  loading/error scenarios when changing ready states.
- Fix validation errors at their source paths, using the reported prop names
  and allowed values. Do not bypass a rail to make a preview render.
- Preview callbacks log sample actions, not real service calls. Do not wire
  production services during a designer session.
- Check direct scenario links, both themes and edited content in the preview.
  Web review does not substitute for native/accessibility/integration testing.

## Design versions

A generated package is an API that apps depend on. After changing a design that
has been released (it has a file in `design/releases/`), or when asked to
release one, follow `.agents/skills/release-design/SKILL.md`. To move an app to
a newer design package, follow `.agents/skills/update-design-package/SKILL.md`.
Never edit files in `design/releases/` by hand.

The standalone token/component generator below remains available. Its default
source is `design/system.json`; TypeScript default-export sources also work.

## Editing a design system (the product loop)

1. Edit `design/system.json`. It must satisfy the Zod model in
   `packages/schema/src/index.ts`.
2. Validate: `pnpm ds check`. Error messages include paths and the list of
   known tokens; fix and re-run until clean.
3. Generate: `pnpm ds build` writes the package to `design/dist/`.
4. Never edit files in `design/dist/` by hand; they are overwritten on build.

### Source model cheatsheet

- Token names: camelCase (`accent`, `surfaceRaised`). Component names:
  PascalCase. Variant/role names: camelCase.
- `colors`: `{ name, light: "#RRGGBB", dark?: "#RRGGBB" }` (dark falls back to light).
- `spacing` / `radius`: `{ name, value }` in dp.
- `typography`: `{ name, fontSize, fontWeight: "100".."900", lineHeight?, letterSpacing?, fontFamily? }`.
- `components` archetypes:
  - `button`: `variants.{name} = { kind: "filled"|"outlined"|"text", background?, foreground?, typography?, radius?, paddingHorizontal?, paddingVertical?, borderColor?, borderWidth? }` plus `defaultVariant`. `kind` maps 1:1 to the `@expo/ui` Button variant.
  - `text`: `roles.{name} = { typography, color?, textAlign? }` plus `defaultRole`.
  - `surface`: `variants.{name} = { background?, radius?, padding?, gap?, borderColor?, borderWidth? }` plus `defaultVariant`.
  - `listRow`, `field`, `toggleRow`, `stateView`, `input`, `segmented`,
    `banner`, `sheet`, `chart`: single-style archetypes (`{ style: {...} }`,
    all values token references). See the Zod model for exact fields; the
    generated README documents props and usage for each.
  - `custom`: the hand-rolled escape hatch. `{ archetype: "custom", name,
    props: { camelCase: "string"|"number"|"boolean"|"string[]"|"number[]" },
    placeholderHeight? }`. The generated package emits a typed slot that
    renders a labeled placeholder until the app injects an implementation
    via `CustomComponentsProvider` (exported from the package). Use it for
    keypads, candle charts, gesture surfaces, virtualized lists — design
    owns where it appears and its prop contract; engineering owns how it
    works. Flow element: `{ kind: "custom", component, props? }` with
    literal props checked against the contract.
- `flows` (wireframes as XState statecharts): `{ name: PascalCase, initial, screens, context? }`.
  - `screens.{camelCase} = { elements, on }`. `on` maps `SCREAMING_SNAKE` events to
    target screen names; states are screens.
  - Elements reference components by archetype: `{ kind: "text", component, role?, text }`,
    `{ kind: "button", component, variant?, label, event }`,
    `{ kind: "surface", component, variant?, children }` (children: text/button only).
  - **Dynamic list element**: `{ kind: "list", component: <listRow-archetype>, items: "<listSlot>",
    title: "{field}", subtitle?: "{field}", value?: "{field}", event?: "EVENT", empty: "text" }`.
    `{field}` interpolates `item["field"]`. When `event` is set, tapping sends
    `{ type: EVENT, id: item.id }` and the machine assigns `context.selected = id`
    (auto-injected). The screen component receives `items: Array<Record<string,string>>` and
    `onEvent(id)` props; the player passes `ctx.items` and a send callback.
  - **Context slots**: `context: { slotName: { initial: "" } }` for scalars (bound inputs,
    bound segmented, copy interpolation); `context: { slotName: { list: true } }` for list slots
    (`Array<Record<string,string>>`, initial `[]`, populated by `task.result`).
  - **Bound segmented**: `{ kind: "segmented", component, options, selected, bind: "slotName" }`.
    When `bind` is set the segmented control reads its selection from `context[slot]` and
    dispatches `UPDATE_{SLOT}` on change. The slot must be a scalar context slot and its
    `initial` must be one of `options`. Unbound segmented elements remain fully static.
  - **Task result**: `task: { service, result: "<listSlot>", onDone, onError }` — on
    `onDone` the service output is assigned to the list slot. The service's return type
    becomes `Promise<Array<Record<string,string>>>` instead of `Promise<void>`.
  - Rails: every transition target must exist, every transition needs a button/list
    sending its event, and every button/list event needs a transition. Screens may
    also declare `after: { delayMs, target }` to auto-advance (loading/
    processing interstitials); it composes with `on`. A screen with
    `presentation: "sheet"` + `sheetComponent` (a sheet-archetype component)
    plays as a bottom sheet; its CLOSE/BACK/CANCEL transition doubles as
    scrim dismissal.
  - Compiles to `src/flows/{Name}.tsx`: `{name}FlowMachine` (createMachine),
    one `{Flow}{Screen}Screen` component per screen with event-callback props
    (`onDelete` for event `DELETE`), and a playable `<{Name}Flow />` wired up
    in the generated Gallery. Production apps import the machine + screen
    components and wire the callbacks to real logic (see `examples/demo`).
- All style fields are token references by name; there are intentionally no
  freeform style escape hatches. Add a token instead. When a component's
  *behavior* cannot be expressed by any archetype, declare it as `custom`
  rather than bending a primitive out of shape.

## Self-dev

`pnpm design:self` runs the live loop on the tool's own UI. Read
`docs/SELF-DEV.md` before changing `design/tool.json` or `examples/gallery`.
After changing the generator, run `pnpm design:self --build` and commit
`design/tool-dist`. CI fails when it is out of date.

## MCP server

`packages/mcp` exposes this workspace as MCP tools (registered in `.mcp.json`).
When the `components` server is connected, start with `get_workspace`. It uses
the same validator, compiler and kit code as `pnpm ds`, so results match.

When changing it: stdout is the protocol, so never log there. TS sources load
in a forked worker because Node would cache them across edits. A new `ds`
capability needs a matching tool and a case in `packages/mcp/src/server.test.ts`.

## Working on the generator itself

- `packages/schema`: model + `starterDesignSystem()`. Keep names strict and
  error messages instructive; LLMs learn the vocabulary from them.
- `packages/validator`: cross-reference rules (unique names, resolvable refs,
  valid defaults, reserved export names).
- `packages/compiler`: emits the package. Generated components wrap the
  universal tier of `@expo/ui` (`Host matchContents` per component) except
  surfaces, which are plain RN `View`s so arbitrary children compose.
- `packages/cli`: `ds` command. Bundled with tsup (`noExternal`) so it runs
  under plain node.

Verification: `pnpm check && pnpm test && pnpm build`, then the product loop
(`pnpm ds check && pnpm ds build`). Commit as you go.

## Preview app

`packages/preview` is a kit-agnostic Expo (web) shell that renders any
generated build one scenario at a time in a browser. It is kit-agnostic; each kit
gets its own Expo entry app. `examples/kit-preview` is the bundled one.

### Architecture

- **`packages/preview/src/PreviewApp.tsx`** — index page (all scenarios grouped
  by screen) + per-scenario renderer. Routing is `window.history` pushState
  (`/Screen/scenarioName`). An error boundary isolates render crashes.
- **`packages/preview/src/ActionLog.tsx`** — ES `Proxy` wraps every callback
  prop so taps/events are captured and shown as toasts + a scrollable log.
- **`packages/preview/src/types.ts`** — `PreviewConfig` interface:
  `{ buildDir, kitPackage, Provider?, setup?, supportsThemeToggle? }`.

### Per-kit entry app

`examples/kit-preview` is the minimal form: `App.tsx` passes the generated
registry to `PreviewApp`, and `metro.config.js` dedupes React. Kits that need
providers, fonts or theme setup add them around `PreviewApp` in `App.tsx`.
Optional `design:doctor` and `design:prepare` package scripts run as launcher hooks.

### Build and serve

```sh
pnpm install --frozen-lockfile
pnpm design:doctor
pnpm design
```

Open the address printed by the launcher. Each scenario has a direct
`/Screen/scenarioName` link. The compiler emits `src/preview.tsx`, including
screen registration and explicit input-binding metadata. Adding screens or using another
kit component must not require editing `App.tsx` or a manual screen switch.

### Live build-status overlay

The preview polls `/design-status.json` (served from `examples/kit-preview/public/`)
every 2 s and displays a banner while building and an expandable error when the
build fails. The file contract:

```json
{ "state": "building" | "ok" | "error", "error": "<full error text>", "durationMs": 123, "ts": 1700000000000 }
```

The designer launcher (`scripts/designer.mjs`) writes this ignored runtime file:
- **Before** each build starts: `{"state":"building","ts":...}`
- **After** a successful build: `{"state":"ok","durationMs":...,"ts":...}`
- **After** a failed build: `{"state":"error","error":"<full stderr>","ts":...}`

The status file is local runtime state, not committed design source. Before the
launcher first runs, a missing status file simply hides the overlay. Starting
`pnpm design` creates it without dirtying the tracked working tree.

### Adding a new kit

1. Copy `examples/kit-preview` and depend on the kit instead of `@example/kit`.
2. Extract the kit manifest and set `kit` in the design source to its path.
3. Wire the kit's theme/gesture providers in `App.tsx`.
4. Confirm the Metro resolver deduplicates `react` and `react-native` from the
   preview project root (prevents duplicate-React `useState` errors when
   watchFolders brings in a sibling repo).

## Kits

A **kit** is a manifest extracted from a TypeScript design-system package.
It drives the tool's awareness of the host app's component set: prop types,
literal unions (enum values), callback signatures, and children slots.

- **Source**: `packages/kit` — `kitManifestSchema` (Zod), TS types, and
  `extractKit()` from `packages/kit/src/extract.ts`. Uses the TypeScript
  compiler API so path aliases and type resolution work correctly.
- **CLI**: `ds kit extract <entry.ts> [--tsconfig <path>] --out <kit.json>
  [--include-inherited]`. Finds the nearest package.json for the name, resolves
  the import specifier from `exports`, and writes the manifest JSON.
- **Prop kinds**: `string`, `number`, `boolean`, `enum` (literal string/number
  union with values), `callback` (parameter types as text), `node`
  (ReactNode/ReactElement/children), `style` (StyleProp/ViewStyle/TextStyle),
  `other` (type text recorded for review).
- **Inherited props**: ViewProps, TextProps, PressableProps, AccessibilityProps
  etc. are skipped by default and counted in `inheritedPropCount`. Pass
  `--include-inherited` to keep them.
- **Test fixtures**: `packages/kit/test-fixtures/basic` (self-contained, no
  react import needed) covers all kinds, forwardRef, memo, non-component
  export filtering. `test-fixtures/subpath` covers subpath export naming.
- **Example**: `examples/basic-kit/kit.json`, extracted from `examples/basic-kit/src/index.ts`.
  Paths in a manifest are relative to the kit package root.

## Kit screens

A **kit screen** is a fully-typed, design-owned screen spec that references real host-app components from a kit manifest.

- **Source model** (`packages/schema`): `KitScreenSpec` = `model` (field → `"string"|"number"|"boolean"|"string[]"|{ list: { field: type } }`), `actions` (SCREAMING_SNAKE → `null|"string"`), `states` (name → `{root: KitScreenElement}`), `scenarios` (name → `{state, model}`, list fields as arrays of rows). `KitScreenElement = {c, props?, children?}` where `c` is a component name from the kit.
- **Prop values**: plain scalars, `{bind: "field"}` (model binding), `{copy: "key", vars?}` (copy with interpolation), `{action: "NAME", withValue?}` (callback dispatch), `{each: "field", as: element}` (dynamic list), `{item: "field"}` (item field access), nested element or element array.
- **Builder helpers** (`packages/schema/src/builder.ts`): `el(c, props, ...children)`, `copy(key, vars?)`, `bind(field)`, `act(action, withValue?)`, `each(field, as)`, `item(field)`.
- **Copy**: optional `copy: Record<string,string>` on the DS with `{var}` interpolation, `copyRules` flags (`noEmDash`, `curlyApostrophes`). Standalone check: `ds copy check <files...> [--rules] [--fix]`.
- **Kit path**: `source.kit` is a path relative to the design source file resolved by the CLI and passed to the validator and compiler.
- **Validator rails** (`packages/validator/src/kitScreens.ts`): 1) component exists in kit, 2) prop exists, 3) required props present, 4) prop value kind matches kit type, 5) bind/item in scope, 6) copy key/var resolution, 7) action declared.
- **Compiler output** (`packages/compiler/src/kitScreens.ts`): emits `src/screens/{Screen}.tsx` (typed model/actions and real kit-rendering screen), `src/copy.ts` (typed copy map), `src/scenarios.ts` (scenario exports), and `src/preview.tsx` (automatic registry and explicit input-binding map). Nothing emitted when no `screens` present.
- **Example**: `design/send-message.ts`, previewed by `examples/kit-preview`.
