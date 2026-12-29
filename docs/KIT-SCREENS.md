# Kit screens: spec

Design authors screens from the app's own kit. This is the
source form, its rails and its output.

## Source

A system source (`design/*.ts`, default export) gains:

```ts
kit: "../examples/basic-kit/kit.json",            // manifest from `ds kit extract`
copy: { "message.title": "New message", ... },   // flat keys
copyRules: { curlyApostrophes: true, noEmDash: true, ... }, // @components/copy CopyRules
screens: {
  MessageCompose: {
    // What the app hands the screen. Types: "string" | "number" | "boolean" | "string[]"
    // | { list: { field: "string" | "number" | "boolean" } } (rows).
    model: { body: "string", recipientName: "string", remaining: "string" },
    // Callbacks the app wires. SCREAMING_SNAKE. Some carry a value.
    actions: { CONTINUE: null, BACK: null, SET_BODY: "string" },
    // Every state the screen can be in, each a full element tree.
    states: {
      ready:   { root: <element> },
      loading: { root: <element> },
      errorNetwork: { root: <element> },
    },
    // Review links. Every state needs at least one scenario.
    scenarios: {
      regular: { state: "ready", model: { body: "Hello", recipientName: "Ana", remaining: "275" } },
      offline: { state: "errorNetwork", model: { ... } },
    },
  },
},
```

Element: `{ c: "Button", props: { ... }, children?: Element[] }`, where `c` is
a kit component name. Prop values:

- literal string / number / boolean
- `{ copy: "message.title", vars?: { name: { bind: "recipientName" } } }`: copy key, `{name}` placeholders filled from vars
- `{ bind: "body" }`: a model field (type must fit the prop kind)
- `{ action: "CONTINUE" }`: callback props only; `{ action: "SET_BODY", withValue: true }` forwards the callback's first argument
- an element or element[] for `node` props
- `{ each: "rows", as: <element> }` for lists: inside, `{ item: "field" }` reads a row field

A builder in `packages/schema/src/builder.ts` style keeps this short
(`el("Button", { variant: "primary", onPress: act("CONTINUE") })`).

## Rails (validator; every message names the path and the allowed values)

1. `c` is a kit component (list close names on miss).
2. Every prop exists on that component; required props are present. Nested `children` satisfy only the actual `children` slot, never another required node prop such as `icon`. Childless components reject nested children.
3. `enum` props take one of the kit's values; `boolean`/`number`/`string` take that literal kind or a bind of that type; `callback` takes only `{action}`; `node` takes elements or copy/bind text; `style` props are rejected (design never writes raw style).
4. `bind` names a model field; `item` is only inside `each`, names a row field, and must match the receiving primitive prop type. `each` produces elements and is accepted only on node props.
5. `copy` keys exist; `{vars}` match the placeholders in the copy text and bind existing model fields; the copy passes `copyRules`. Copy cannot be used in place of a callback, boolean, number, enum, or style prop.
6. Every action is used by at least one state; every used action is declared.
7. Every state has a scenario; every scenario names a real state, supplies every declared model field with the right type, and rejects undeclared fields. List fields take an array of rows, each with exactly the declared row fields. `[]` is an empty list.

Write list data straight into the scenario:

```ts
model: { items: { list: { id: "string", title: "string" } }, tags: "string[]" },
// in a scenario
model: { items: [{ id: "1", title: "Milk" }, { id: "2", title: "Eggs" }], tags: ["food"] },
```

The preview's Sample data panel shows lists read-only. Edit them in the source.

Copy interpolation replaces every occurrence of each placeholder. Quotes,
backticks, newlines, backslashes, and `${...}` remain literal text, not generated
code. Bound model values are inserted once and never re-interpreted as copy.
Literal prop strings also preserve their original characters, including `&amp;`.

Kit manifests are required build dependencies for kit screens. A missing,
malformed, or unreadable declared manifest makes `ds check` and `ds build` fail,
not warn and skip the checks. A source with screens but no `kit` path also fails.
Both absolute paths and paths relative to the design source are supported.

## Output (`ds build`)

Per screen `src/screens/{Screen}.tsx`:

```ts
export type MessageComposeModel = { body: string; recipientName: string; remaining: string };
export type MessageComposeState = "ready" | "loading" | "errorNetwork";
export type MessageComposeActions = { onContinue: () => void; onBack: () => void; onSetBody: (v: string) => void };
export function MessageComposeScreen(p: { state: MessageComposeState; model: MessageComposeModel } & MessageComposeActions): JSX.Element
```

It imports kit components from the manifest's import specifier and switches on
`state`. Copy is emitted to `src/copy.ts` (a typed map) and used through it.
`src/scenarios.ts` exports every screen's scenarios (`{ screen, scenario,
state, model }`) for the preview. `src/preview.tsx` automatically imports every
screen, wires declared callbacks, exports the explicit action-to-field map and
re-exports scenarios. Preview adapters use this registry rather than maintaining
a screen switch. Only declared input bindings patch local sample values.
The app imports the same screen and passes its real state, model and callbacks;
tsc checks the seam. See `DESIGNER.md` for the independently runnable workspace.
