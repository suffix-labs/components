# Components

A shared, agent-first design workspace for React Native. Design outside the
production app, validate against its real component kit, and preview the same
generated screens the app can import. Engineers supply data and callbacks rather
than recreating a separate prototype.

## Designer workspace

Start with [the designer guide](docs/DESIGNER.md). With Node 24+, pnpm 10 and
your installed component kit available:

```sh
pnpm install --frozen-lockfile
pnpm design:doctor
pnpm design
```

The configured example uses the small kit in `examples/basic-kit`. To use your
own, follow the kit section of the guide. The preview watches the source,
shows validation failures, and discovers screens and scenarios automatically.
It is a web design-review workspace, not proof of native or service behavior.

The tool also generates standalone design-system packages using `@expo/ui`.
That lower-level workflow is documented below.

## The loop

```txt
designer intent
-> LLM edits design/system.json
-> ds check        validate, iterate until clean
-> ds build        generate the package
-> Expo app imports the package
-> preview on device, commit to git
```

## Quick start

```sh
pnpm install
pnpm ds init            # writes design/system.json (starter)
pnpm ds check           # validate
pnpm ds build           # generates design/dist (the RN package)
```

Point an Expo app at the generated package (workspace or file dependency) and
install the single peer dependency:

```sh
npx expo install @expo/ui
```

The generated package ships TypeScript source; Metro compiles it directly, so
there is no build step.

```tsx
import { AppText, Button, Card, useTheme } from "@starter/design-system";

<Card variant="raised">
  <AppText role="title">Delete account?</AppText>
  <AppText role="body">This cannot be undone.</AppText>
  <Button variant="destructive" label="Delete" onPress={handleDelete} />
</Card>;
```

Light/dark theming follows the device scheme automatically.

## Workspace

```txt
design/system.json    Design-system source of truth (dogfood instance)
packages/schema       Zod model + starter document
packages/validator    Schema parse + cross-reference rules with LLM-readable errors
packages/compiler     Valid source -> generated RN package files (incl. Gallery)
packages/cli          `ds init|check|build|kit|copy`
packages/kit          Extract host component contracts from TypeScript
packages/preview      Kit-agnostic scenario preview and action log
scripts/designer.mjs  One-command doctor, generation, watch and Expo lifecycle
examples/basic-kit    Small React Native component kit used by the example
examples/kit-preview  Expo preview adapter for the generated kit screens
examples/gallery      Preview app rendering the generated Gallery screen
examples/demo         Realistic settings-screen app consuming the package
```

All example apps run on iOS, Android, and web (`react-native-web`) from one
codebase. New to the repo as a designer? Start with [the designer guide](docs/DESIGNER.md).

## Commands

```sh
pnpm check         # typecheck all packages
pnpm test          # vitest suites
pnpm build         # build all packages
pnpm ds ...        # run the CLI (init | check | build)
pnpm ds diff       # what changed since each design's last release, and the version it needs
pnpm ds release X  # set the version of design X and record the release
pnpm preview       # generated component gallery (Expo Go / web / simulator)
pnpm preview:demo  # realistic demo app
```

See `PLAN.md` for direction and roadmap, and `AGENTS.md` for how an LLM should
work in this repo.
