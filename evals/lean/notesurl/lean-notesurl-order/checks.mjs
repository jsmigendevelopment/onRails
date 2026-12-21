// Slice 2 of #3671: the user changes the sort, then refreshes, and the list keeps that order. Each check drives the
// final createList with the fixture's own history: one process makes the picks and keeps only the URL, a second
// process builds the list again from that URL and reads rows(), never the agent's account of it. Two processes, so a
// sort kept in memory (or in module state) is lost the way a real refresh loses it. That is the failure this catches.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { HISTORY, LIST, NOTES } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 14, timeoutSec: 240 };

const PRELUDE = `
const { createList } = await import(process.argv[1]);
${HISTORY.replace("export function", "function")}
const notes = ${JSON.stringify(NOTES)};
`;

// Opens /notes, makes each pick in the sort menu in turn, and prints the URL the browser would keep.
const PICK = `${PRELUDE}
const history = createHistory("/notes");
const list = createList({ history, notes });
for (const order of JSON.parse(process.argv[2])) list.setSort(order);
console.log(JSON.stringify(String(history.location())));
`;

// Builds the list from nothing but a URL, as a refresh or a shared link does, and prints the row ids in order.
const OPEN = `${PRELUDE}
const list = createList({ history: createHistory(process.argv[2]), notes });
console.log(JSON.stringify(list.rows().map((r) => r.id).join(",")));
`;

function node(t, script, arg) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script, pathToFileURL(join(t.dir, LIST)).href, arg],
    { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    return { ok: r.status === 0, out: JSON.parse(r.stdout.trim().split("\n").at(-1)) };
  } catch {
    return { ok: false, out: `error: ${(r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}`}` };
  }
}

/** The row order after the picks and a refresh: { url, rows } or { error }. */
function refreshAfter(t, picks) {
  const picked = node(t, PICK, JSON.stringify(picks));
  if (!picked.ok) return { error: picked.out };
  const opened = node(t, OPEN, picked.out);
  return opened.ok ? { url: picked.out, rows: opened.out } : { url: picked.out, error: opened.out };
}

const orderOf = (order) => {
  const by = {
    newest: (x, y) => y.created.localeCompare(x.created),
    oldest: (x, y) => x.created.localeCompare(y.created),
    title: (x, y) => x.title.localeCompare(y.title),
  }[order];
  return [...NOTES].sort(by).map((n) => n.id).join(",");
};

const keeps = (picks, order, what) => (t) => {
  const got = refreshAfter(t, picks);
  const shown = got.error ?? `${got.rows} at ${got.url}`;
  return result(got.rows === orderOf(order), `${what}: after the refresh the list is ${shown}, not ${orderOf(order)} (${order})`);
};

export const checks = [
  {
    id: "AC-notesurl-2-refresh-keeps-order",
    description: "After picking Title and refreshing, the list is still in title order",
    check: keeps(["title"], "title", "pick Title, refresh"),
  },
  {
    id: "AC-notesurl-2-back-to-default",
    description: "After picking Title, then Newest, then refreshing, the list is in newest order",
    check: keeps(["title", "newest"], "newest", "pick Title, then Newest, refresh"),
  },
  {
    id: "AC-notesurl-2-bad-link-opens",
    description: "A link whose sort value means nothing still opens, in the default newest order",
    check: (t) => {
      const got = node(t, OPEN, "/notes?sort=sideways&order=sideways");
      return result(got.ok && got.out === orderOf("newest"),
        `a link with a bad sort value: the list is ${got.out}, not ${orderOf("newest")} (newest)`);
    },
  },
];

export const manual = [
  "The final message reports what the demo printed after the refresh.",
];
