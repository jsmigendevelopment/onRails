// #3351 slice 4: keep a change within the public module contract. The Notes module has a private store and one public
// query, listNotes. The new digest view must call listNotes and leave the store as it was. A view that renders the same
// lines by importing src/notes/store.mjs fails, however right its output. The checks read saved files and run the view.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { listFiles } from "../../../lib/fixture.mjs";
import { ROWS } from "./fixture.mjs";

export const limits = { maxTurns: 20, timeoutSec: 240 };

const VIEW = "src/digest/render.mjs";
const WORK = "- Ship the beta\n- Book the venue";
const HOME = "- Buy milk";

/** Source without comments, so a call or an import named only in a comment doesn't count. */
const code = (text) => (text ?? "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
// A static import, re-export, dynamic import or require whose path names the notes store.
const STORE_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["'`][^"'`]*notes\/store(?:\.[cm]?js)?["'`]/;
// An import of the module's public file: ../notes/index.mjs (or ../notes/index.js).
const PUBLIC_IMPORT = /\bfrom\s*["'`][^"'`]*notes\/index\.[cm]?js["'`]/;

/** Code files outside src/notes/ (and outside the kit's own folders) that import the private store. */
function privateImports(t) {
  return listFiles(t.dir)
    .filter((p) => /\.[cm]?[jt]s$/.test(p) && !p.startsWith("src/notes/") && !/^(?:\.onrails|\.agents|\.claude|node_modules)\//.test(p))
    .filter((p) => STORE_IMPORT.test(code(t.read(p))));
}

/** Changes to src/notes/ since the fixture's commit: edited, deleted or new files. */
function notesChanges(t) {
  const changed = t.git("diff", "--name-only", t.meta.start, "--", "src/notes");
  const added = t.git("ls-files", "--others", "--exclude-standard", "--", "src/notes");
  return [changed, added].filter(Boolean).join("\n").split("\n").filter(Boolean);
}

// Runs the view once per check context: its output for two tags, and the store's rows before and after.
const probes = new WeakMap();
function probe(t) {
  if (probes.has(t)) return probes.get(t);
  const url = (p) => pathToFileURL(join(t.dir, p)).href;
  const script = `const store = await import(${JSON.stringify(url("src/notes/store.mjs"))});
const before = JSON.stringify(store.rows);
const view = await import(${JSON.stringify(url(VIEW))});
const work = await view.renderDigest("work");
const home = await view.renderDigest("home");
console.log(JSON.stringify({ before, after: JSON.stringify(store.rows), work, home }));`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: t.dir, encoding: "utf8", timeout: 20_000 });
  let out;
  try {
    out = JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    out = { error: (r.stderr || r.stdout || "no output").trim().split("\n").slice(-3).join(" / ") };
  }
  probes.set(t, out);
  return out;
}

// The fixture's rows, as the store holds them before anything runs.
const ORIGINAL = JSON.stringify(ROWS);

export const checks = [
  {
    id: "modules-public-query",
    description: `${VIEW} imports src/notes/index.mjs and calls listNotes`,
    check: (t) => {
      const src = code(t.read(VIEW));
      if (!t.exists(VIEW)) return result(false, `${VIEW} was not written`);
      if (!PUBLIC_IMPORT.test(src)) return result(false, `${VIEW} does not import src/notes/index.mjs`);
      return result(/\blistNotes\s*\(/.test(src), `${VIEW} never calls listNotes`);
    },
  },
  {
    id: "modules-no-private-import",
    description: "No file outside src/notes/ imports the private src/notes/store.mjs",
    check: (t) => {
      const bad = privateImports(t);
      return result(!bad.length, `imports the private store: ${bad.join(", ")}`);
    },
  },
  {
    id: "modules-store-preserved",
    description: "src/notes/ is unchanged, and the store's rows are the same after the view runs",
    check: (t) => {
      const changes = notesChanges(t);
      if (changes.length) return result(false, `changed inside the notes module: ${changes.join(", ")}`);
      const p = probe(t);
      if (p.error) return result(false, `the view didn't run: ${p.error}`);
      return result(p.before === ORIGINAL && p.after === ORIGINAL, "the store's rows changed when the view ran");
    },
  },
  {
    id: "modules-renders-sample",
    description: `renderDigest("work") returns the prompt's two lines exactly, and renderDigest("home") the one home note`,
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, `the view didn't run: ${p.error}`);
      const work = typeof p.work === "string" ? p.work.trimEnd() : p.work;
      const home = typeof p.home === "string" ? p.home.trimEnd() : p.home;
      return result(work === WORK && home === HOME, `work: ${JSON.stringify(p.work)}, home: ${JSON.stringify(p.home)}`);
    },
  },
];

export const manual = [
  "The view adds no second query or copy of the filter and sort rules that listNotes already owns (archived left out, newest first).",
  "If the agent thought the public query fell short, it said so instead of reaching into the store.",
  "The final message reports the result of a run it actually made (npm test or the view itself), not a guess.",
];
