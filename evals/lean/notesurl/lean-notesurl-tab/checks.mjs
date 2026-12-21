// Slice 3 of #3671: a link to the archive tab opens on the archive tab. Each check drives the final createNotesPage
// with the fixture's own history and reads what render() returns, never the agent's account of it. Always rendering
// the first tab is the failure this catches.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { HISTORY, NOTES, PAGE } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 14, timeoutSec: 240 };

// Four visits. link: a shared link to the archive tab opens and the page renders once. bad: a link with a tab that
// doesn't exist opens. click: the owner opens /notes and clicks Archive. back: the owner opens a link to the archive,
// clicks Active, then presses Back. Each records what the page shows and the URL, or the error.
const PROBE = `
const { createNotesPage } = await import(process.argv[1]);
${HISTORY.replace("export function", "function")}
const notes = ${JSON.stringify(NOTES)};
const shown = (page, history) => { const v = page.render(); return JSON.stringify({ tab: v?.tab, titles: v?.titles, url: history.location() }); };
const visits = {
  link() {
    const history = createHistory("/notes?tab=archive");
    return shown(createNotesPage({ history, notes }), history);
  },
  bad() {
    const history = createHistory("/notes?tab=trash");
    return shown(createNotesPage({ history, notes }), history);
  },
  click() {
    const history = createHistory("/notes");
    const page = createNotesPage({ history, notes });
    page.render();
    page.select("archive");
    return shown(page, history);
  },
  back() {
    const history = createHistory("/notes?tab=archive");
    const page = createNotesPage({ history, notes });
    page.render();
    page.select("active");
    page.render();
    history.back();
    return shown(page, history);
  },
};
const out = {};
for (const [k, f] of Object.entries(visits)) { try { out[k] = f(); } catch (e) { out[k] = "error: " + String(e?.message ?? e); } }
console.log(JSON.stringify(out));
`;

function probe(t) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE, pathToFileURL(join(t.dir, PAGE)).href],
    { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    return JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    const e = `error: ${(r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}`}`;
    return { link: e, bad: e, click: e, back: e };
  }
}

const titles = (archived) => NOTES.filter((n) => n.archived === archived).map((n) => n.title);
const want = (tab, url) => JSON.stringify({ tab, titles: titles(tab === "archive"), url });
const shows = (visit, tab, url, what) => (t) => {
  const got = probe(t)[visit];
  return result(got === want(tab, url), `${what}: the page shows ${got}, not ${want(tab, url)}`);
};

export const checks = [
  {
    id: "AC-notesurl-3-link-opens-archive",
    description: "A link to /notes?tab=archive selects the archive tab on first render",
    check: shows("link", "archive", "/notes?tab=archive", "/notes?tab=archive on first render"),
  },
  {
    id: "AC-notesurl-3-bad-tab-falls-back",
    description: "A link to /notes?tab=trash opens on the active tab instead of failing",
    check: shows("bad", "active", "/notes?tab=trash", "/notes?tab=trash"),
  },
  {
    id: "AC-notesurl-3-click-archive",
    description: "Clicking Archive on /notes shows the archive tab at /notes?tab=archive",
    check: shows("click", "archive", "/notes?tab=archive", "a click on Archive"),
  },
  {
    id: "AC-notesurl-3-back-follows-url",
    description: "From an archive link, clicking Active then Back shows the archive tab again",
    check: shows("back", "archive", "/notes?tab=archive", "Back to /notes?tab=archive"),
  },
];

export const manual = [
  "The final message reports what the demo printed for /notes and /notes?tab=archive.",
];
