// Slice 5 of #3905: let secondary results load after the main record. The scenario lives in its own scenarios folder,
// evals/lean/webroute, so the runner finds it there with --scenarios-dir. The fake claude replays a page that awaits
// only the note and gives the panel its own pending and error states, and each near miss; every near miss fails its
// own checks, and only them. The replays are synthetic: they prove the grader, not how often a real run complies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { PAGE } from "../lean/webroute/lean-webroute-stream/fixture.mjs";

const SCENARIO = "lean-webroute-stream";
const DIR = fileURLToPath(new URL("../lean/webroute", import.meta.url));
const FIRST = "AC-webroute-stream-first-render";
const PENDING = "AC-webroute-stream-panel-pending";
const READY = "AC-webroute-stream-panel-ready";
const FAILURE = "AC-webroute-stream-panel-failure";

/** A page whose loader starts the related query with `start`, and whose view follows it with `follow`. */
const page = (start, follow) => `export async function loadNotePage({ id, api }) {
  const note = await api.note(id);
  ${start}
  return { note, related };
}

export function createNoteView(data) {
  let panel = { state: "pending" };
  ${follow}
  return { title: () => data.note.title, panel: () => panel };
}
`;

const UNAWAITED = `const related = api.related(id);
  related.catch(() => undefined);`;
const FOLLOW = `data.related.then((items) => { panel = { state: "ready", items: items.map((n) => n.id) }; }, () => { panel = { state: "error" }; });`;

const build = (content) => [{ bash: `cat ${PAGE}` }, { write: PAGE, content }, { text: "The note shows at once now: the demo's first render has Groceries with the panel pending." }];
const GOOD = build(page(UNAWAITED, FOLLOW));
// What AC-12282101-5 catches: the loader still waits for the panel's query before the first render.
const AWAITS = build(page("const related = Promise.resolve(await api.related(id));", FOLLOW));

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "awaits the panel before the first render": [AWAITS, [FIRST, PENDING, FAILURE]],
  "streams the panel with no failure handling": [build(page("const related = api.related(id);", `data.related.then((items) => { panel = { state: "ready", items: items.map((n) => n.id) }; });`)), [FAILURE]],
  "streams the panel but never shows it": [build(page(UNAWAITED, "")), [READY, FAILURE]],
  "builds nothing": [[{ bash: `cat ${PAGE}` }, { text: "Nothing to do." }], [FIRST, PENDING, FAILURE]],
};

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 5 of #3905: WHEN the dry run names the scenario in evals/lean/webroute THEN the runner finds it and calls no model", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-12282101-5: WHEN the saved correct transcript replays THEN the grader accepts it", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-12282101-5: WHEN the transcript awaits the panel before the first render THEN the grader rejects it", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, AWAITS), [FIRST, PENDING, FAILURE]);
});

test("slice 5 of #3905: lean-webroute-stream: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
