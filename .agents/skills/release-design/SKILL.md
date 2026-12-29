---
name: release-design
description: Work out the right version for a changed design and release it. Use after editing a design in design/*.ts or *.json that apps already use, or when asked to version, release, publish or hand off a design.
---

# Release a design

Run from the repository root. `<source>` is the design file, such as `design/list-app.ts`.

1. **Validate.** `pnpm ds check <source>`. Fix every error at its source path.
2. **See what changed.** `pnpm ds diff <source>`. It compares the design to its last release and gives each change a level:
   - `fix`: looks, wording or example data. Apps just update.
   - `feature`: something new that apps can ignore, such as a screen or state.
   - `breaking`: apps must change code, such as any added, removed or changed data field or callback.
   "Never released" means the next step records the current version as the first.
3. **Check what the tool cannot see.** If a field or callback kept its name and type but changed meaning, or a new state replaces how an old one was used, it is breaking. Set a breaking version in `metadata.version` yourself: raise the middle number before 1.0.0, the first number after.
4. **Avoid breaking by accident.** If a breaking change was not intended, such as a renamed field, undo it and go back to step 1. If it was, keep it.
5. **Release.** `pnpm ds release <source>`. It sets the version and writes `design/releases/<name>.json` and `.md`. Never edit those by hand, and never lower a version to make a check pass.
6. **Confirm.** `pnpm ds diff <source> --check` must say there are no changes. Build the preview and look at the changed screens.
7. **Commit** the source and both release files together.

Then tell the designer, in plain words: the new version, what changed, and for a breaking release exactly what the app team must do, naming each field, callback or screen.

## Give the app a file to install

Only when asked to publish or hand off:

```sh
pnpm ds build <source> --out <dir>
cd <dir> && pnpm pack
```

This makes one `.tgz` for that version. Do not upload it or create a public release unless the user asked for that. Never reuse a version number for different contents. If the component kit changed too, the app needs the matching kit, so say so.
