#!/usr/bin/env node
/**
 * Launch the components MCP server over stdio. Rebuilds the bundle first so it
 * matches the checkout. Stdout belongs to the protocol, so build output goes
 * to stderr.
 */
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const build = spawnSync("pnpm", ["--silent", "--filter", "@components/mcp", "build"], { cwd: root, stdio: ["ignore", 2, 2] });
if (build.status !== 0) {
  console.error("components MCP server failed to build. Run 'pnpm install --frozen-lockfile' in", root);
  process.exit(1);
}
process.env.COMPONENTS_WORKSPACE ??= root;
await import("../packages/mcp/dist/server.js");
