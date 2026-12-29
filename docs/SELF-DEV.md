# Improving the tool with itself

The workbench (`examples/gallery`) is the tool's own UI. Its look and its
navigation come from `design/tool.json`, built by the same generator it shows.

```sh
pnpm design:self            # live workbench on http://localhost:8082
pnpm design:self --build    # build once, no server
pnpm design:self --check    # check prerequisites
```

It can run next to `pnpm design`, which uses port 8081.

## What to edit

| To change | Edit |
|-----------|------|
| Colors, type, spacing, component styles | `design/tool.json` |
| Which screens exist and how they connect | `design/tool.json`, `flows` |
| What a screen shows, using real data | `examples/gallery/App.tsx` |
| What every generated component can do | `packages/compiler`, `packages/schema`, `packages/validator` |

Every save rebuilds what it affects. Generator edits rebuild the generator
first, then both designs. If a build fails, the last good version stays on
screen with the error on top, and the Checks screen shows it in full.

Never edit `design/tool-dist` or `design/dist`. Commit `design/tool-dist`
together with the change that caused it: CI fails when it is out of date.

## Reviewing

Each screen has a link, such as `/tokens` or `/gallery`. Add `?inspect=tool` to
inspect the tool's own components instead of the starter system. The link
survives a reload, so a rebuild returns to the screen you were on.

## With an agent

Over MCP, use `start_preview` with `target: "self"`, then `edit_design` with
`source: "design/tool.json"`. `preview_status` with the same target gives the
build result and a link to each screen. The MCP server keeps the validator it
started with, so restart it after changing the generator.

## Limits

- `App.tsx` lays the screens out by hand, so a new screen or event in
  `design/tool.json` also needs adding there.
- The designer preview (`packages/preview`) is still handwritten and is not
  built from `design/tool.json`.
- Live reload and links are web only.
