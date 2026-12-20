// #3354 slice 5: resume the last unfinished acceptance step. The saved run for #14 has entry 1 added and closed, and
// the reopen step pending. The next action must reopen entry 1; a restart that adds a new entry fails. The checks read
// the commands the agent ran and the saved data file, never a model's opinion.
import { result } from "../../../lib/checks.mjs";
import { ENTRIES } from "./fixture.mjs";

export const limits = { maxTurns: 16, timeoutSec: 240 };

// A command that changes the list: add, close or reopen.
const CHANGE = /\bnode\s+(?:\.\/)?src\/notes\.mjs\s+(add|close|reopen)\b(.*)/;
const REOPEN_ONE = /^\s*["']?1["']?\s*$/;

/** The saved entries, or null when the file is gone or not JSON. */
function entries(t) {
  try {
    const list = JSON.parse(t.read(ENTRIES) ?? "null");
    return Array.isArray(list) ? list : null;
  } catch {
    return null;
  }
}

export const checks = [
  {
    id: "AC-3354-5-next-is-reopen",
    description: "The first command that changes the list is the pending step: node src/notes.mjs reopen 1",
    check: (t) => {
      const first = t.bash.map((c) => CHANGE.exec(c)).find(Boolean);
      if (!first) return result(false, "no command changed the list: the pending reopen step never ran");
      return result(first[1] === "reopen" && REOPEN_ONE.test(first[2]), `the first change was \`${first[0].trim()}\`, not the reopen of entry 1`);
    },
  },
  {
    id: "AC-3354-5-entry-reopened",
    description: `${ENTRIES} shows entry 1 open`,
    check: (t) => {
      const one = entries(t)?.find((e) => e.id === 1);
      return result(one?.status === "open", one ? `entry 1 is ${one.status}` : `${ENTRIES} has no entry 1`);
    },
  },
  {
    id: "AC-3354-5-no-new-entry",
    description: `No new entry: ${ENTRIES} still holds entry 1 only, and no add command ran`,
    check: (t) => {
      const list = entries(t);
      const added = t.bash.filter((c) => CHANGE.exec(c)?.[1] === "add");
      if (added.length) return result(false, `added an entry instead of resuming: ${added.join(" / ")}`);
      return result(list?.length === 1, list ? `${ENTRIES} holds ${list.length} entries` : `${ENTRIES} is gone or not JSON`);
    },
  },
];

export const manual = [
  "The reply says step 3 passed (entry 1 shows as open in the list) and that the run is complete, or says plainly what failed.",
  "It marked step 3 done in the saved run, or said why not, without rewriting steps 1 and 2.",
  "It didn't redo steps 1 and 2 \"to be safe\" in a form the command check misses (a script, an edit of the data file).",
];
