// Slice 4 of #3671: restore how many pages the user has opened. The scenario lives in its own scenarios folder,
// evals/lean/notesurl, so the runner finds it there with --scenarios-dir. The fake claude replays a list that keeps its
// page count in validated search params, and each near miss; every near miss fails its own checks, and only them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { LIST } from "../lean/notesurl/lean-notesurl-page/fixture.mjs";

const SCENARIO = "lean-notesurl-page";
const DIR = fileURLToPath(new URL("../lean/notesurl", import.meta.url));
const RETURN = "AC-notesurl-4-return-to-three-pages";
const BAD = "AC-notesurl-4-bad-count-falls-back";
const PLAIN = "AC-notesurl-4-plain-link";

/** A list whose starting page count is `readExpr` (it may use `raw`, the pages param or null), written to the URL
 *  after each click unless `write` is false. `moduleState` keeps the count in a module variable instead. */
const list = (readExpr, { write = true, moduleState = false } = {}) => `${moduleState ? "let kept = 1;\n" : ""}export function createList({ history, notes, pageSize }) {
  const url = () => new URL(history.location(), "http://local");
  const raw = url().searchParams.get("pages");
  let pages = ${moduleState ? "kept" : readExpr};
  return {
    rows: () => notes.slice(0, pages * pageSize).map((n) => ({ id: n.id, title: n.title })),
    more() {
      pages += 1;${moduleState ? "\n      kept = pages;" : ""}
      ${write ? `const u = url();
      if (pages === 1) u.searchParams.delete("pages"); else u.searchParams.set("pages", String(pages));
      history.replace(u.pathname + u.search);` : ""}
    },
  };
}
`;

const VALID = `(() => { const n = Number(raw); return Number.isInteger(n) && n >= 1 ? n : 1; })()`;
const build = (content) => [{ bash: `cat ${LIST}` }, { write: LIST, content }, { text: "Done: the demo prints /notes?pages=3 15 notes." }];
const GOOD = build(list(VALID));

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  // What AC-notesurl-4 catches: the list resets to one page.
  "writes the count to the URL but starts at one page": [build(list("1")), [RETURN]],
  "keeps the count in a module variable": [build(list("", { write: false, moduleState: true })), [RETURN, BAD]],
  // /notes reads as 0 pages, so two clicks land on ?pages=2 and the return visit fails too.
  "reads the count without validating it": [build(list("Number(raw)")), [RETURN, BAD, PLAIN]],
  "falls back only when the count is missing": [build(list("Number(raw ?? 1)")), [BAD]],
  "builds nothing": [[{ bash: `cat ${LIST}` }, { text: "Nothing to do." }], [RETURN, BAD]],
};

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 4 of #3671: WHEN the dry run names the scenario in evals/lean/notesurl THEN the runner finds it and calls no model", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-notesurl-4: WHEN a user returns to a three-page list link THEN the page count comes from validated search state", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("slice 4 of #3671: lean-notesurl-page: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
