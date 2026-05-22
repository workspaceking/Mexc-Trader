/**
 * Paper-drive entry point — runs the engine's integration tests under vitest.
 * Those tests cover the same discipline-critical scenarios you would want to
 * walk by hand: happy loop, SL placement failure → force-close, KILL flow,
 * recovery on boot, and pre-sizing breakers.
 *
 *   pnpm tsx scripts/paper-drive.ts
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const engineDir = resolve(here, "../apps/engine");

console.log("Running engine integration tests against the paper MEXC client...\n");
const result = spawnSync(
  process.execPath,
  [
    resolve(engineDir, "node_modules/vitest/vitest.mjs"),
    "run",
    "test/integration",
  ],
  { cwd: engineDir, stdio: "inherit" },
);
process.exit(result.status ?? 1);
