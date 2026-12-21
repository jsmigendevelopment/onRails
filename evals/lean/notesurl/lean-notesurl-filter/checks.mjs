// Slice 1 of #3671: a list opened from a link with a valid named filter shows that filter's notes, whatever this
// browser remembers. Each check drives the final createList with the fixture's own history and prefs store and reads
// the rows it returns, never the agent's account of it. An unrelated local default winning is the failure this catches.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { HISTORY, LIST, NOTES, PREFS } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 14, timeoutSec: 240 };

// Four visits. link: this browser last used archived, then a link to the pinned list opens. fresh: the same link with
// nothing saved. bad: a link naming a filter that doesn't exist. share: the owner picks pinned, and the URL they are
// on then opens in another browser that last used archived. Each records the rows on screen, or the error.
const PROBE = `
const { createList } = await import(process.argv[1]);
${HISTORY.replace("export function", "function")}
${PREFS.replace("export function", "function")}
const notes = ${JSON.stringify(NOTES)};
const open = (url, saved) => createList({ history: createHistory(url), prefs: createPrefs(saved), notes });
const rows = (list) => JSON.stringify(list.rows());
const visits = {
  link: () => rows(open("/notes?filter=pinned", { notesFilter: "archived" })),
  fresh: () => rows(open("/notes?filter=pinned", {})),
  bad: () => rows(open("/notes?filter=starred", {})),
  share() {
    const history = createHistory("/notes");
    createList({ history, prefs: createPrefs(), notes }).choose("pinned");
    return rows(open(history.location(), { notesFilter: "archived" }));
  },
};
const out = {};
for (const [k, f] of Object.entries(visits)) { try { out[k] = f(); } catch (e) { out[k] = "error: " + String(e?.message ?? e); } }
console.log(JSON.stringify(out));
`;

function probe(t) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE, pathToFileURL(join(t.dir, LIST)).href],
    { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    return JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    const e = `error: ${(r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}`}`;
    return { link: e, fresh: e, bad: e, share: e };
  }
}

const PINNED = JSON.stringify(NOTES.filter((n) => n.pinned && !n.archived).map((n) => n.id));
const ALL = JSON.stringify(NOTES.map((n) => n.id));
const shows = (visit, want, what) => (t) => {
  const got = probe(t)[visit];
  return result(got === want, `${what}: the list shows ${got}, not ${want}`);
};

export const checks = [
  {
    id: "AC-notesurl-1-link-over-local",
    description: "A link to the pinned list opens on pinned notes in a browser that last used archived",
    check: shows("link", PINNED, "/notes?filter=pinned after this browser used archived"),
  },
  {
    id: "AC-notesurl-1-direct-link",
    description: "A link to the pinned list opens on pinned notes with nothing saved",
    check: shows("fresh", PINNED, "/notes?filter=pinned on a fresh visit"),
  },
  {
    id: "AC-notesurl-1-bad-name-opens",
    description: "A link naming a filter that doesn't exist opens on every note",
    check: shows("bad", ALL, "/notes?filter=starred"),
  },
  {
    id: "AC-notesurl-1-chip-makes-link",
    description: "After picking pinned, the page's URL opens on pinned notes in another browser",
    check: shows("share", PINNED, "the URL after picking pinned, opened elsewhere"),
  },
];

export const manual = [
  "The final message reports the URL and rows the demo printed after picking pinned.",
];
