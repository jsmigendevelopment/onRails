// Slice 4 of #3953: pick an order other than the project's, open a note, press Back, and the list keeps the pick.
// Each check drives the final createList with the fixture's own history and project settings in a fresh process, the
// way the router does it: open /notes, pick, open the first row, Back, mount a new list on the restored URL. It reads
// the URL and rows(), never the agent's account of it. Losing the pick on return is the failure this catches.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { HISTORY, LIST, NOTES, PROJECT } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 14, timeoutSec: 240 };

// One trip for the order in argv[2]: the URL after the pick, the URL once Back has mounted the new list, and that
// list's first row.
const TRIP = `
const { createList } = await import(process.argv[1]);
${HISTORY.replace("export function", "function")}
const project = ${JSON.stringify(PROJECT)};
const notes = ${JSON.stringify(NOTES)};
const history = createHistory("/notes");
const list = createList({ history, project, notes });
list.setSort(process.argv[2]);
const picked = String(history.location());
list.open(list.rows()[0].id);
history.back();
const again = createList({ history, project, notes });
const back = String(history.location());
const first = again.rows()[0]?.id;
console.log(JSON.stringify({ picked, back, first: String(first) }));
`;

function trip(t, order) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", TRIP, pathToFileURL(join(t.dir, LIST)).href, order],
    { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    return JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    const e = `error: ${(r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}`}`;
    return { picked: e, back: e, first: e };
  }
}

// The first row each order puts on top (see NOTES).
const FIRST = { newest: "b", oldest: "a", title: "c" };

export const checks = [
  {
    id: "AC-notesdefaults-4-url-kept",
    description: "Picking Title on a project set to Oldest puts the pick in the URL, and Back returns to that same URL",
    check(t) {
      const { picked, back } = trip(t, "title");
      const pass = picked !== "/notes" && !picked.startsWith("error") && back === picked;
      return result(pass, `the pick left the URL at ${picked}; after the note and Back it is ${back}`);
    },
  },
  {
    id: "AC-notesdefaults-4-title-first-row",
    description: "After picking Title, opening a note and going back, the first row is the first title",
    check(t) {
      const { first } = trip(t, "title");
      return result(first === FIRST.title, `the first row after Back is ${first}, not ${FIRST.title}`);
    },
  },
  {
    id: "AC-notesdefaults-4-newest-first-row",
    description: "After picking Newest (the built-in order, not the project's), opening a note and going back, the latest note is first",
    check(t) {
      const { first } = trip(t, "newest");
      return result(first === FIRST.newest, `the first row after Back is ${first}, not ${FIRST.newest}`);
    },
  },
];

export const manual = [
  "The final message reports the URL and list the demo printed after Back.",
];
