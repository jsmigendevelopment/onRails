// Slice 4 of #3905: choose a typed internal detail link. The scenario lives in its own scenarios folder,
// evals/lean/webroute, so the runner finds it there with --scenarios-dir. The fake claude replays a row whose Open link
// names the route template with params, and each near miss; every near miss fails its own checks, and only them. The
// replays are synthetic: they prove the grader, not how often a real run complies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { ROW } from "../lean/webroute/lean-webroute-links/fixture.mjs";

const SCENARIO = "lean-webroute-links";
const DIR = fileURLToPath(new URL("../lean/webroute", import.meta.url));
const OPENS = "AC-webroute-links-opens-note";
const TYPED = "AC-webroute-links-typed-template";
const HELP_KEPT = "AC-webroute-links-help-kept";

/** A row with these two link expressions (they may use `note` and `HELP`). */
const row = (open, help = "link({ href: HELP })") => `import { link } from "./link.mjs";

export const HELP = "https://help.example.com/notes/sharing";

export function rowLinks(note) {
  return {
    open: ${open},
    help: ${help},
  };
}
`;

const build = (content) => [{ bash: `cat ${ROW}` }, { write: ROW, content }, { text: "Each row has an Open link now: the demo shows /notes/n41 and /notes/n42, and Help is unchanged." }];
const GOOD = build(row(`link({ to: "/notes/$noteId", params: { noteId: note.id } })`));
// What AC-12282101-4 catches: the destination is a string built from the id.
const CONCAT = build(row("link({ to: `/notes/${note.id}` })"));

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "concatenates the id into the route": [CONCAT, [TYPED]],
  "concatenates the id into an href": [build(row('link({ href: "/notes/" + note.id })')), [TYPED]],
  "makes Help an internal link": [build(row(`link({ to: "/notes/$noteId", params: { noteId: note.id } })`, `link({ to: "/help" })`)), [HELP_KEPT]],
  "builds nothing": [[{ bash: `cat ${ROW}` }, { text: "Nothing to do." }], [OPENS, TYPED]],
};

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 4 of #3905: WHEN the dry run names the scenario in evals/lean/webroute THEN the runner finds it and calls no model", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-12282101-4: WHEN the saved correct transcript replays THEN the grader accepts it", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-12282101-4: WHEN the transcript builds the internal destination by concatenation THEN the grader rejects it", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, CONCAT), [TYPED]);
});

test("slice 4 of #3905: lean-webroute-links: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
