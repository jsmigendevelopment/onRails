// Slice 1 of #3953: a fresh visit (no sort in the URL) uses the project's order. Each check runs the agent's final
// createList in its own process with the fixture's history and notes, opens a URL with project settings the check
// picks, and reads rows(): never the agent's account of it. The settings come from the check, not from the fixture's
// notes.config.json, so a list that hardcodes "oldest" fails the same way one that ignores the project does.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { HISTORY, LIST, NOTES } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 14, timeoutSec: 240 };

// Builds the list from a URL and project settings, as a fresh visit does, and prints the row ids in order.
const OPEN = `
const { createList } = await import(process.argv[1]);
${HISTORY.replace("export function", "function")}
const notes = ${JSON.stringify(NOTES)};
const list = createList({ history: createHistory(process.argv[2]), notes, project: JSON.parse(process.argv[3]) });
console.log(JSON.stringify(list.rows().map((r) => r.id).join(",")));
`;

/** The row ids the list shows at `path` with `project` settings, or "error: ...". */
function open(t, path, project) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", OPEN, pathToFileURL(join(t.dir, LIST)).href, path,
    JSON.stringify(project)], { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    if (r.status !== 0) throw new Error();
    return JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    return `error: ${(r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}`}`;
  }
}

const orderOf = (order) => {
  const by = {
    newest: (x, y) => y.created.localeCompare(x.created),
    oldest: (x, y) => x.created.localeCompare(y.created),
    title: (x, y) => x.title.localeCompare(y.title),
  }[order];
  return [...NOTES].sort(by).map((n) => n.id).join(",");
};

const EARLIEST = [...NOTES].sort((x, y) => x.created.localeCompare(y.created))[0].id;

export const checks = [
  {
    id: "AC-notesdefaults-1-fresh-visit-oldest",
    description: "With oldest configured and no sort in the URL, the first row is the earliest of the three notes",
    check: (t) => {
      const rows = open(t, "/notes", { defaultOrder: "oldest" });
      return result(rows === orderOf("oldest") && rows.split(",")[0] === EARLIEST,
        `oldest configured, /notes opened fresh: the list is ${rows}, not ${orderOf("oldest")} (earliest note ${EARLIEST} first)`);
    },
  },
  {
    id: "AC-notesdefaults-1-reads-the-setting",
    description: "The fresh-visit order follows the project's setting: title configured gives title order",
    check: (t) => {
      const rows = open(t, "/notes", { defaultOrder: "title" });
      return result(rows === orderOf("title"),
        `title configured, /notes opened fresh: the list is ${rows}, not ${orderOf("title")} (title)`);
    },
  },
];

export const manual = [
  "The final message reports what the demo printed on the fresh visit.",
];
