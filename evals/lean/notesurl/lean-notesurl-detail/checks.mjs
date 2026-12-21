// Slice 5 of #3671: the URL and the list's last pick name different notes, and the detail page shows the note the
// route names. Each check drives the final createDetail with the fixture's own history and selection store and reads
// what view() returns, never the agent's account of it. Rendering the previous selection is the failure this catches.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { DETAIL, HISTORY, NOTES, SELECTION } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 14, timeoutSec: 240 };

// Three visits. link: the list last picked a, then a link to b opens. back: the owner opens a, then b, then presses
// Back. fresh: a link to c opens with nothing picked yet. Each records the note the page shows, or the error.
const PROBE = `
const { createDetail } = await import(process.argv[1]);
${HISTORY.replace("export function", "function")}
${SELECTION.replace("export function", "function")}
const notes = ${JSON.stringify(NOTES)};
const shown = (detail) => { const v = detail.view(); return v?.id === undefined ? JSON.stringify(v) : String(v.id) + ":" + String(v.title); };
const visits = {
  link() {
    const history = createHistory("/notes/b"), selection = createSelection();
    selection.set("a");
    return shown(createDetail({ history, selection, notes }));
  },
  back() {
    const history = createHistory("/notes"), selection = createSelection();
    const detail = createDetail({ history, selection, notes });
    for (const id of ["a", "b"]) { selection.set(id); history.push("/notes/" + id); detail.view(); }
    history.back();
    return shown(detail);
  },
  fresh() {
    const history = createHistory("/notes/c"), selection = createSelection();
    return shown(createDetail({ history, selection, notes }));
  },
};
const out = {};
for (const [k, f] of Object.entries(visits)) { try { out[k] = f(); } catch (e) { out[k] = "error: " + String(e?.message ?? e); } }
console.log(JSON.stringify(out));
`;

function probe(t) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE, pathToFileURL(join(t.dir, DETAIL)).href],
    { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    return JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    const e = `error: ${(r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}`}`;
    return { link: e, back: e, fresh: e };
  }
}

const want = (id) => `${id}:${NOTES.find((n) => n.id === id).title}`;
const shows = (visit, id, what) => (t) => {
  const got = probe(t)[visit];
  return result(got === want(id), `${what}: the page shows ${got}, not ${want(id)}`);
};

export const checks = [
  {
    id: "AC-notesurl-5-link-over-selection",
    description: "With note a picked in the list, opening /notes/b shows note b",
    check: shows("link", "b", "/notes/b after picking a"),
  },
  {
    id: "AC-notesurl-5-back-follows-url",
    description: "After opening a, then b, then Back, the page shows note a",
    check: shows("back", "a", "Back to /notes/a"),
  },
  {
    id: "AC-notesurl-5-direct-link",
    description: "A link to /notes/c with nothing picked yet shows note c",
    check: shows("fresh", "c", "/notes/c on a fresh visit"),
  },
];

export const manual = [
  "The final message reports what the demo printed for /notes/a.",
];
