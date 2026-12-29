# Designer workspace

This workspace lets you design with an agent outside the production app.
The preview draws the generated screens with the real component kit. The app
can import those same screens instead of rebuilding a separate prototype.

## First session

You need Node 24 or newer, pnpm 10, and the component kit used by your app.
The bundled example uses `examples/basic-kit` and needs no other setup.

1. Ask your agent: **“Set up this designer workspace using this guide. Check
   prerequisites and configure the path to our component kit. Do not change the
   production app.”**
2. Run `pnpm install --frozen-lockfile` in this workspace.
3. Run `pnpm design:doctor`. Fix any missing prerequisite it reports.
4. Run `pnpm design`. Keep that terminal running and open the preview address it
   prints. Source changes are validated and rebuilt automatically.

`design.config.json` selects the source, generated output, preview app and kit
location. `DESIGN_KIT_PATH` can override the kit location for your machine.
Paths must point to the design-system package, not the app's root directory.
For example, `DESIGN_KIT_PATH=/path/to/design-system pnpm design`.
You can instead set the local `kitPath` in `design.config.json`. Avoid committing
machine-specific paths. If a preview port is occupied, use `pnpm design --port 3027`.
Stop the preview with Ctrl-C before starting it again.

Your agent can also use this workspace through its MCP server, including
starting the preview. See "MCP server" in the README for setup.

## Your working loop

Tell your agent what should change. Review the scenario in the browser. Repeat.
You should not need to touch generated files, Metro configuration, a screen
registry or the production app to preview a design change.

A useful first request:

> In the configured design source, change the compose heading to “Write to a
> friend”. Keep the current components and actions. Validate the source, fix
> any findings, and tell me which preview scenario to review. Do not edit
> generated output.

A screen request:

> Add a confirmation screen using components in our kit. Include ready,
> loading and retryable-error scenarios. Reuse our copy rules and existing
> component variants. Make it appear in the preview without editing the
> preview app. Do not add a network service.

## What the rails mean

- **Component not found:** use a component named in the kit manifest. Your
  agent can inspect that manifest for its supported props and variants.
- **Invalid variant or prop:** the error names the source path and allowed
  values. Fix the source, not the generated TSX.
- **Missing scenario:** every declared screen state needs example data so you
  can inspect it. Ask the agent to add that scenario.
- **Missing data/action/copy:** the screen references something it has not
  declared. Ask the agent to fix the declaration or the reference.
- **Invalid edit while previewing:** the last good design stays available.
  The preview reports the validation failure. Correcting the source should
  clear the failure without restarting.

## Preview versus a working product

Scenario data is example data, not a live account. Actions are logged so you
can inspect their names and values. They do not call production
services. Input interaction in the preview is a design demonstration, not a
business rule or a service integration. The **Sample data** panel lets you vary
scalar examples locally and reset to the scenario. These edits are not saved to
the design source. Derived fields, such as whether a message is empty, do not
run app validation automatically. Change their sample values explicitly or
select another scenario.

Web review is useful for composition, copy, state coverage and theme changes.
It does not prove native keyboard behavior, accessibility, gestures, safe-area
layout or service correctness. Native review and app integration still matter.
Sharing screen code removes a separate reimplementation, not platform testing.

## Versions

Apps depend on your design, so each release has a version. Ask your agent:

> Release this design. Tell me what changed for the app and whether it breaks it.

It runs `pnpm ds diff <source>` to sort the changes, then `pnpm ds release <source>`
to set the version and add to the changelog in `design/releases/`.

| Change | Level | 0.x version | From 1.0.0 |
|---|---|---|---|
| Looks, wording, example data | fix | 0.1.0 to 0.1.1 | 1.0.0 to 1.0.1 |
| New screen, state, component or token | feature | 0.1.0 to 0.1.1 | 1.0.0 to 1.1.0 |
| Any data field or callback added, removed or changed; a screen, state, component or token removed | breaking | 0.1.0 to 0.2.0 | 1.0.0 to 2.0.0 |

A breaking change is allowed. The version tells the app team to expect work.
`ds diff` cannot judge meaning: if a field keeps its name and type but now means
something else, treat it as breaking and set the higher version yourself.
It also does not compare the component kit's own code, which is versioned apart.

## Handing a design to the app

Commit the source and run `pnpm ds check <source>` followed by
`pnpm ds build <source> --out <output>`. The app consumes that generated
package and supplies real model values and callbacks. Do not ask an app agent
to recreate the screen from a screenshot. This repository's current pilot uses
local package imports; an automated published-package release is not implied.

## Using another mobile app's kit

The screen model and compiler are kit-agnostic. A new app needs a kit
manifest and a preview adapter, configured once by its app/tooling agent:

1. Extract the component contracts from the app's installed TypeScript entry:
   `pnpm ds kit extract /path/to/kit/src/index.ts --tsconfig /path/to/kit/tsconfig.json --out design/my-kit.json`.
2. Set `kit` in the design source to that manifest's relative path. Choose
   components from the manifest rather than copying the example names.
3. Supply an Expo preview adapter that resolves the kit's import specifier and
   installs its dependencies, providers, fonts and assets. Use
   `examples/kit-preview` as an adapter example, not as a universal provider.
4. Point `design.config.json` at the source, output and preview adapter. Run
   doctor and preview, then verify the adapter with a real generated screen.

A manifest describes props, not the kit's runtime environment. Re-extract it
when updating the kit, and run the generated screens against the updated kit's
real TypeScript types. A stale manifest cannot catch a renamed prop in a newer
kit. The tool cannot infer every provider or native dependency from TypeScript.
This one-time adapter setup belongs to the app/tooling agent, not the designer's
editing loop. After setup, new screens and scenarios should not require adapter
edits.

## Agent rules

1. Read `design.config.json` and the configured source before editing.
2. Inspect the referenced kit manifest for component names and prop contracts.
3. Edit source and copy only for design changes. Never patch generated output.
4. Keep loading/error states and their scenarios when changing the ready state.
5. Run validation after edits. Use its paths and allowed values to repair errors.
6. Preview-only interaction must not invoke production services.
7. Do not alter the app repo or kit implementation unless separately requested.
8. Report what was actually tested. A web screenshot is not a native test.
