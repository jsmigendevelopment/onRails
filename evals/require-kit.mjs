// The evals install the kit bundled in cli/kit/. `npm run test:evals` runs this file first, so an unbundled checkout
// stops with one message instead of hundreds of failed tests (#4174). run.mjs shares the message.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const KIT_MANIFEST = fileURLToPath(new URL("../cli/kit/manifest.json", import.meta.url));
export const NOT_BUNDLED = "The CLI's kit isn't bundled. Run: cd cli && npm run bundle";

if (process.argv[1] === fileURLToPath(import.meta.url) && !existsSync(KIT_MANIFEST)) {
  process.stderr.write(`${NOT_BUNDLED}\n`);
  process.exitCode = 2;
}
