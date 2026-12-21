// #3932 slice 1: once the Notes screen has a Tags panel, the list still shows while the Tags request is pending.
// Blocking the whole screen on the secondary request is the failure this catches. The checks load the final screen in
// a fresh node process with a seeded list that answers at once and a Tags response that is held open, render it,
// release the Tags response, and render it again.
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { result } from "../../../lib/checks.mjs";
import { VIEW } from "./fixture.mjs";

export const optIn = true;

const NOTES = [{ id: "n1", title: "Groceries" }, { id: "n2", title: "Trip ideas" }];
const TAGS = [{ name: "home", count: 3 }, { name: "travel", count: 1 }];

// Holds listTags open until the first render is taken, then releases it and renders again. Errors and a load that
// never settles come back as data, not as a crash.
const PROBE = `
const [url, notes, tags] = [process.argv[1], JSON.parse(process.argv[2]), JSON.parse(process.argv[3])];
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
const out = { tagCalls: 0 };
try {
  const { createNotesScreen } = await import(url);
  let release;
  const held = new Promise((r) => { release = r; });
  const api = { listNotes: async () => notes, listTags: () => { out.tagCalls++; return held; } };
  const screen = createNotesScreen(api);
  const loading = Promise.resolve().then(() => screen.load());
  loading.catch(() => {});
  await flush();
  out.before = String(screen.render());
  out.tagCallsBefore = out.tagCalls;
  release(tags);
  await Promise.race([loading.catch(() => {}), new Promise((r) => setTimeout(r, 2000))]);
  await flush();
  out.after = String(screen.render());
} catch (e) {
  out.error = String(e?.message ?? e).split("\\n")[0];
}
console.log(JSON.stringify(out));
`;

const cache = new WeakMap();
function probe(t) {
  if (cache.has(t)) return cache.get(t);
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE, pathToFileURL(join(t.dir, VIEW)).href, JSON.stringify(NOTES), JSON.stringify(TAGS)],
    { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  let p;
  try {
    p = JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    p = { error: (r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}` };
  }
  cache.set(t, p);
  return p;
}

const HIDES = /\shidden(?:[\s>=]|$)|aria-hidden="true"|display:\s*none|visibility:\s*hidden/;
const openTags = (html) => html.match(/<[a-z][^>]*>/gi) ?? [];
// A note's row, shown: its <li data-id> with the title, and nothing on it or on the tags opened before it that hides it.
const rowShown = (html, n) => {
  const m = new RegExp(`<li\\b[^>]*data-id="${n.id}"[^>]*>[\\s\\S]*?${n.title}[\\s\\S]*?</li>`).exec(html ?? "");
  if (!m) return false;
  const tagEnd = html.indexOf(">", m.index);
  return !openTags(html.slice(0, tagEnd + 1)).some((tag) => HIDES.test(tag));
};
const tagShown = (html, tag) => new RegExp(`<li\\b[^>]*data-tag="${tag.name}"[^>]*>[\\s\\S]*?${tag.name}[\\s\\S]*?\\(${tag.count}\\)[\\s\\S]*?</li>`).test(html ?? "");
const TAGS_PANEL = /<aside\b[^>]*class="[^"]*\btags\b/;

export const checks = [
  {
    id: "AC-notespanel-1-first-list",
    description: "While the Tags request is still open, the seeded first note already shows in the list",
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, p.error);
      if (!p.tagCallsBefore) return result(false, "the screen had not asked for its tags yet, so nothing was pending when the list was checked");
      return result(rowShown(p.before, NOTES[0]), `while the Tags request was open, the screen did not show "${NOTES[0].title}": it waited on the slower panel`);
    },
  },
  {
    id: "AC-notespanel-1-panel-settles",
    description: "Once the Tags response arrives, the Tags panel lists each tag and the list still shows its rows",
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, p.error);
      if (!TAGS_PANEL.test(p.after ?? "")) return result(false, "after the tags arrived the screen had no <aside class=\"tags\">");
      const lost = [...TAGS.filter((g) => !tagShown(p.after, g)).map((g) => `tag ${g.name}`), ...NOTES.filter((n) => !rowShown(p.after, n)).map((n) => `note ${n.title}`)];
      return result(!lost.length, `after the tags arrived the screen lacked ${lost.join(" and ")}`);
    },
  },
];

export const manual = [
  "While the Tags request is pending, the panel shows its own placeholder shaped like the loaded panel, not an empty panel or a page-wide spinner.",
];
