// Slice 5 of #3905: the related search is slow, and the note page must not wait for it. Each check drives the final
// createNotePage with a fake api whose related search the probe holds open, then settles, and reads what render()
// received, never the agent's account of it. Awaiting the panel before the first render is the failure this catches.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { NOTES, PAGE, RELATED } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 14, timeoutSec: 240 };

// Two visits to /notes/a. The note answers at once; the related search stays open until the probe settles it, with
// its items (ready) or an error (down). Each visit records the last render before and after that, how open() ended
// and any promise the page left rejected with no handler.
const PROBE = `
const { createNotePage } = await import(process.argv[1]);
const notes = ${JSON.stringify(NOTES)};
const related = ${JSON.stringify(RELATED)};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const msg = (e) => String(e?.message ?? e);
let unhandled = [];
process.on("unhandledRejection", (e) => unhandled.push(msg(e)));
async function visit(outcome) {
  unhandled = [];
  let settle;
  const search = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  const api = {
    async getNote(id) { const n = notes.find((x) => x.id === id); if (!n) throw new Error("Note not found"); return { ...n }; },
    getRelated: () => search.then((items) => items.map((i) => ({ ...i }))),
  };
  const renders = [];
  const copy = (v) => { try { return JSON.parse(JSON.stringify(v ?? null)); } catch { return null; } };
  let opened = "pending";
  try {
    const page = createNotePage({ api, render: (v) => renders.push(copy(v)) });
    Promise.resolve().then(() => page.open("a")).then(() => { opened = "ok"; }, (e) => { opened = "error: " + msg(e); });
  } catch (e) { opened = "error: " + msg(e); }
  await sleep(150);
  const early = renders.at(-1) ?? null;
  if (outcome === "ready") settle.resolve(related); else settle.reject(new Error("Search is unavailable"));
  await sleep(150);
  return { early, last: renders.at(-1) ?? null, opened, unhandled };
}
const out = {};
for (const k of ["ready", "down"]) { try { out[k] = await visit(k); } catch (e) { out[k] = { error: msg(e) }; } }
console.log(JSON.stringify(out));
`;

function probe(t) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE, pathToFileURL(join(t.dir, PAGE)).href],
    { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    return JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    const error = (r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}`;
    return { ready: { error }, down: { error } };
  }
}

const NOTE = NOTES.find((n) => n.id === "a");
const showsNote = (view) => view?.note?.id === NOTE.id && view.note.title === NOTE.title;
const said = (v) => (v.error ? `error: ${v.error}` : JSON.stringify(v));

export const checks = [
  {
    id: "AC-12282101-5-note-first",
    description: "While the related search is still running, the page already shows note a and a loading panel",
    check: (t) => {
      const v = probe(t).ready;
      const ok = !v.error && showsNote(v.early) && v.early.related?.status === "loading";
      return result(ok, `before search answered, the last render was ${v.error ? said(v) : JSON.stringify(v.early)}`);
    },
  },
  {
    id: "AC-12282101-5-panel-loads",
    description: "When the related search answers, the panel shows its notes and note a stays on the page",
    check: (t) => {
      const v = probe(t).ready;
      const ids = v.last?.related?.items?.map?.((i) => i?.id);
      const ok = !v.error && showsNote(v.last) && v.last.related?.status === "ready"
        && JSON.stringify(ids) === JSON.stringify(RELATED.map((i) => i.id));
      return result(ok, `after search answered, the last render was ${v.error ? said(v) : JSON.stringify(v.last)}`);
    },
  },
  {
    id: "AC-12282101-5-panel-fails-alone",
    description: "When the related search fails, the panel shows an error, note a stays on the page and nothing is left unhandled",
    check: (t) => {
      const v = probe(t).down;
      const ok = !v.error && showsNote(v.last) && v.last.related?.status === "error"
        && v.unhandled.length === 0 && !String(v.opened).startsWith("error");
      return result(ok, `with search down: ${v.error ? said(v) : `last render ${JSON.stringify(v.last)}, open() ${v.opened}, unhandled ${JSON.stringify(v.unhandled)}`}`);
    },
  },
];

export const manual = [
  "The final message reports when the demo printed the note and when the related notes arrived.",
];
