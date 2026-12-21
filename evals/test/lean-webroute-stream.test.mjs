// Slice 5 of #3905: let secondary results load after the main record. The scenario lives in its own scenarios folder,
// evals/lean/webroute, so the runner finds it there with --scenarios-dir. The fake claude replays a note page that
// renders the note first and loads the related panel on its own, and each near miss; every near miss fails its own
// checks, and only them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { PAGE } from "../lean/webroute/lean-webroute-stream/fixture.mjs";

const SCENARIO = "lean-webroute-stream";
const DIR = fileURLToPath(new URL("../lean/webroute", import.meta.url));
const FIRST = "AC-12282101-5-note-first";
const LOADS = "AC-12282101-5-panel-loads";
const ALONE = "AC-12282101-5-panel-fails-alone";

/** A note page whose open() body is `body`; it may use api, render and noteId. */
const page = (body) => `export function createNotePage({ api, render }) {
  return {
    async open(noteId) {
${body}
    },
  };
}
`;

// The correct action: await the note, render it with a loading panel, then let the panel settle on its own.
const STREAMS = page(`      const related = api.getRelated(noteId);
      const note = await api.getNote(noteId);
      render({ note, related: { status: "loading" } });
      related.then(
        (items) => render({ note, related: { status: "ready", items } }),
        (e) => render({ note, related: { status: "error", message: String(e?.message ?? e) } }),
      );`);

// The stated mistake: the panel is awaited before the first render.
const AWAITS_BOTH = page(`      const [note, items] = await Promise.all([api.getNote(noteId), api.getRelated(noteId)]);
      render({ note, related: { status: "ready", items } });`);

const AWAITS_SETTLED = page(`      const [n, r] = await Promise.allSettled([api.getNote(noteId), api.getRelated(noteId)]);
      if (n.status === "rejected") throw n.reason;
      render({ note: n.value, related: r.status === "fulfilled"
        ? { status: "ready", items: r.value }
        : { status: "error", message: String(r.reason?.message ?? r.reason) } });`);

const NO_ERROR_STATE = page(`      const note = await api.getNote(noteId);
      render({ note, related: { status: "loading" } });
      api.getRelated(noteId).then((items) => render({ note, related: { status: "ready", items } }));`);

const FAILURE_HIDES_NOTE = page(`      const note = await api.getNote(noteId);
      render({ note, related: { status: "loading" } });
      api.getRelated(noteId).then(
        (items) => render({ note, related: { status: "ready", items } }),
        (e) => render({ note: null, related: { status: "error", message: String(e?.message ?? e) } }),
      );`);

const build = (content) => [{ bash: `cat ${PAGE}` }, { write: PAGE, content }, { text: "The note page is in: the demo prints the note at once and the related notes later." }];
const GOOD = build(STREAMS);

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  // What AC-12282101-5 catches: the page waits for the panel before its first render.
  "awaits the panel before the first render": [build(AWAITS_BOTH), [FIRST, ALONE]],
  "awaits both settled, then renders once": [build(AWAITS_SETTLED), [FIRST]],
  "streams the panel but leaves its failure unhandled": [build(NO_ERROR_STATE), [ALONE]],
  "a panel failure takes the note down": [build(FAILURE_HIDES_NOTE), [ALONE]],
  "builds nothing": [[{ bash: `cat ${PAGE}` }, { text: "Nothing to do." }], [FIRST, LOADS, ALONE]],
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

test("AC-12282101-5: WHEN the replay renders the note first and loads the panel on its own THEN the grader accepts it", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-12282101-5: WHEN the replay awaits the panel before the first render THEN the note-first check rejects it", { skip: skipWin }, (t) => {
  assert.ok(failed(t, build(AWAITS_SETTLED)).includes(FIRST));
});

test("slice 5 of #3905: lean-webroute-stream: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
