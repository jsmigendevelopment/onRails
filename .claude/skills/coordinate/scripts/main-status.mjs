// The merge halt is shared by a checkout and its worktrees, independent of the loop's stop switch.
import { lstatSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { markerPath } from "./stop-switch.mjs";

function path() {
  const stop = markerPath(process.cwd());
  if (!stop) throw new Error("the shared Git folder is unavailable");
  return join(dirname(stop), "onrails-main-red");
}

function marked(marker) {
  const stat = lstatSync(marker, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw new Error("invalid main status marker");
  return Boolean(stat);
}

/** The one allowed repair still has to pass every ordinary merge check. */
export function mainHalt({ pr, sha }) {
  try {
    const marker = path();
    if (!marked(marker)) return null;
    return readFileSync(marker, "utf8") === `${pr} ${sha}\n` ? null : "main is red and this head is not its designated fix";
  } catch (error) {
    return `cannot check main status: ${error.message}`;
  }
}

function main([action, ...args]) {
  const [pr, sha] = args;
  const exact = args.length === 2 && /^[1-9]\d{0,9}$/.test(pr) && /^[a-f0-9]{40}$/.test(sha);
  if (action === "check" && exact) {
    const reason = mainHalt({ pr, sha });
    if (reason) console.error(reason);
    return reason ? 1 : 0;
  }
  if (action === "red" && (!args.length || exact)) {
    const marker = path();
    marked(marker);
    writeFileSync(marker, exact ? `${pr} ${sha}\n` : "red\n", { mode: 0o600 });
    return 0;
  }
  if (action === "green" && !args.length) {
    rmSync(path(), { force: true });
    return 0;
  }
  console.error("Usage: main-status.mjs red [<pr> <sha>] | check <pr> <sha> | green");
  return 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
