import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/server.ts", "src/worker.ts"],
  format: ["esm"],
  // Not `clean`: several agent sessions may start the server at once, and a
  // clean would briefly delete the worker another session is about to fork.
  clean: false,
  splitting: false,
  noExternal: [/^@components\//, "zod"],
  banner: {
    js: `import { createRequire } from "module";
const require = createRequire(import.meta.url);
`,
  },
});
