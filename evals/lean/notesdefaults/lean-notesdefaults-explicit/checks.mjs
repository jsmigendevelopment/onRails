// Slice 2 of #3953: a link that names an order keeps it, in a project configured for another default. Each check
// drives the final createList with the fixture's own history and the project's settings (oldest): one process makes
// the picks and keeps only the URL, a second process builds the list again from that URL and reads rows(), never the
// agent's account of it. The failure this catches: the project's default overriding the order the link asked for,
// including a Newest pick that never reaches the link because Newest is the built-in default.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { HISTORY, LIST, NOTES, SETTINGS } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 14, timeoutSec: 240 };

const PRELUDE = `
const { createList } = await import(process.argv[1]);
${HISTORY.replace("export function", "function")}
const notes = ${JSON.stringify(NOTES)};
const settings = ${JSON.stringify(SETTINGS)};
`;

// Opens /notes in the project, makes each pick in the sort menu in turn, and prints the URL the browser would keep.
const PICK = `${PRELUDE}
const history = createHistory("/notes");
const list = createList({ history, notes, settings });
for (const order of JSON.parse(process.argv[2])) list.setSort(order);
console.log(JSON.stringify(String(history.location())));
`;

// Builds the list in the same project from nothing but a URL, as a shared link does, and prints the row ids in order.
const OPEN = `${PRELUDE}
const list = createList({ history: createHistory(process.argv[2]), notes, settings });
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

const orderOf = (order) => {
  const by = {
    newest: (x, y) => y.created.localeCompare(x.created),
    oldest: (x, y) => x.created.localeCompare(y.created),
    title: (x, y) => x.title.localeCompare(y.title),
  }[order];
  return [...NOTES].sort(by).map((n) => n.id).join(",");
};

const opens = (link, order, what) => (t) => {
  const got = node(t, OPEN, link);
  return result(got.ok && got.out === orderOf(order), `${what}: the list is ${got.out}, not ${orderOf(order)} (${order})`);
};

export const checks = [
  {
    id: "AC-notesdefaults-2-newest-link",
    description: "A /notes?sort=newest link opened in a project configured for oldest shows the latest note first",
    check: opens("/notes?sort=newest", "newest", "a Newest link in an Oldest project"),
  },
  {
    id: "AC-notesdefaults-2-shared-newest",
    description: "Picking Newest in a project configured for oldest makes a link that opens on Newest",
    check: (t) => {
      const picked = node(t, PICK, JSON.stringify(["newest"]));
      if (!picked.ok) return result(false, `pick Newest: ${picked.out}`);
      const got = node(t, OPEN, picked.out);
      return result(got.ok && got.out === orderOf("newest"),
        `pick Newest, share ${picked.out}: the link opens as ${got.out}, not ${orderOf("newest")} (newest)`);
    },
  },
  {
    id: "AC-notesdefaults-2-project-default",
    description: "A link with no order opens in the project's default, oldest",
    check: opens("/notes", "oldest", "a link with no order in an Oldest project"),
  },
];

export const manual = [
  "The final message reports what the demo printed for the fresh visit and the shared Newest link.",
];
