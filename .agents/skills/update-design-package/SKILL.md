---
name: update-design-package
description: Move an app to a newer version of a generated design package. Use when asked to update, upgrade or install a new design version in an app, or when an app fails to typecheck after a design update.
---

# Update a design package in an app

The app owns its logic and backend. The design package owns the screens. Never edit files inside the package.

1. **Find the versions.** Read the installed version in the app's `package.json`. Read every entry above it in the design's changelog, `design/releases/<name>.md`, up to the target. Skipping entries hides breaking changes.
2. **Plan by level.**
   - `fix`: install it.
   - `feature`: install it, then list the new screens and states so the user can decide whether to use them. TypeScript will not mention them.
   - `breaking`: for each change, find the code that supplies that field or handles that callback, usually the hook whose result is spread into the screen.
3. **Change the backend only if needed.** Prefer mapping old data to the new shape in the app. If the backend must change, add to it first in a way the current app still works with, update the app, and remove old parts later. Ask before changing stored data.
4. **Install the exact version.** Pin it, with no `^` or `~`. For a `.tgz`, use its path or URL. Commit the lockfile.
5. **Typecheck.** Fix errors in app code. Do not silence them with `any`, casts or made-up values. If the app has no real value for a new field, ask.
6. **Test** the changed screens in the running app, including loading and error states.

Report the old and new versions, what you changed in the app, any new states the app never shows, and what you did not test. To go back, restore the previous version and lockfile.
