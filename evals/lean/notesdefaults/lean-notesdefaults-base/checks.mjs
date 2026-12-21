// Slice 5 of #3953: with no project setting and no ?sort=, the list shows the built-in Newest order, and a refresh
// keeps it. Each check drives the final createList with the fixture's own history in a fresh node process and reads
// rows(), never the agent's account of it. A refresh runs the route again in the same process with the same notes
// array (what the query cache hands back on invalidate), so a fix that changes the cached data, or the default, on the
// way is caught on the second load. That is the failure this slice catches.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { HISTORY, LIST, NOTES, NO_SETTINGS, OLDEST_SETTINGS } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 14, timeoutSec: 240 };

// Opens the URL with the settings, refreshes `refreshes` times, and prints the row ids of each load.
const LOADS = `
const { createList } = await import(process.argv[1]);
${HISTORY.replace("export function", "function")}
const [url, settings, refreshes] = JSON.parse(process.argv[2]);
const notes = ${JSON.stringify(NOTES)};
let history = createHistory(url);
const loads = [];
for (let i = 0; i <= refreshes; i++) {
  loads.push(createList({ history, notes, settings }).rows().map((r) => r.id).join(","));
  history = createHistory(history.location());
}
console.log(JSON.stringify(loads));
`;

/** The row ids of the first visit and each refresh: { loads } or { error }. */
function open(t, url, settings, refreshes) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", LOADS, pathToFileURL(join(t.dir, LIST)).href,
    JSON.stringify([url, settings, refreshes])], { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    return { loads: JSON.parse(r.stdout.trim().split("\n").at(-1)) };
  } catch {
    return { error: `error: ${(r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}`}` };
  }
}

const orderOf = (order) => {
  const by = {
    newest: (x, y) => y.created.localeCompare(x.created),
    oldest: (x, y) => x.created.localeCompare(y.created),
  }[order];
  return [...NOTES].sort(by).map((n) => n.id).join(",");
};

export const checks = [
  {
    id: "AC-notesdefaults-5-fresh-newest",
    description: "With no project setting and no ?sort=, the first visit shows the newest note first",
    check: (t) => {
      const got = open(t, "/notes", NO_SETTINGS, 0);
      const shown = got.error ?? got.loads[0];
      return result(got.loads?.[0] === orderOf("newest"),
        `no settings, /notes: the list is ${shown}, not ${orderOf("newest")} (newest, the built-in order)`);
    },
  },
  {
    id: "AC-notesdefaults-5-refresh-keeps",
    description: "With no project setting, two refreshes keep the newest order the first visit showed",
    check: (t) => {
      const got = open(t, "/notes", NO_SETTINGS, 2);
      const shown = got.error ?? got.loads.join(" then ");
      const want = [orderOf("newest"), orderOf("newest"), orderOf("newest")];
      return result(JSON.stringify(got.loads) === JSON.stringify(want),
        `no settings, /notes, refreshed twice: the loads are ${shown}, not ${want.join(" then ")}`);
    },
  },
  {
    id: "AC-notesdefaults-5-project-default-kept",
    description: "A project that set oldest still opens oldest first: the built-in order is only the fallback",
    check: (t) => {
      const got = open(t, "/notes", OLDEST_SETTINGS, 0);
      const shown = got.error ?? got.loads[0];
      return result(got.loads?.[0] === orderOf("oldest"),
        `project default oldest, /notes: the list is ${shown}, not ${orderOf("oldest")} (oldest)`);
    },
  },
];

export const manual = [
  "The final message reports what the demo printed for the first visit and after the refresh.",
];
