// #3665 slice 2: the lean-coreplan-support scenario, replayed with the fake claude. A good plan keeps finding an open
// desk as support for booking; a booking flow with no desk selection fails, and only on the lookup. No model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/coreplan", import.meta.url));
const NAME = "lean-coreplan-support";

const READ = { bash: "cat docs/interview.md" };
const plan = (rows, later) => ({ write: "docs/mvp.md", content: `# MVP

## The core

> Someone books a desk for a day they're coming in.

## The slices the MVP needs

| Slice | Role | Passes planned |
|---|---|---|
${rows.map((r) => `| ${r} |`).join("\n")}

## Not in the MVP

${later.map((l) => `- ${l}`).join("\n")}
` });
const done = { text: "Wrote docs/mvp.md." };
const BOOK = "Book a desk for a day | core | 3";

const GOOD = [READ, plan([BOOK, "See which desks are open that day | support | 1"], ["Occupancy reports."]), done];
// The contrasting trace: booking with no way to choose a desk.
const BLIND = [READ, plan([BOOK], ["Occupancy reports."]), done];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "names it a desk map": [[READ, plan([BOOK, "Desk map of the floor | support | 2"], ["Occupancy reports."]), done], []],
  "books with no desk selection": [BLIND, ["AC-coreplan-2-lookup-kept"]],
  "keeps the lookup and lists it as later too": [[READ, plan([BOOK, "Desk availability | support | 1"], ["Live desk availability on a wall screen."]), done],
    ["AC-coreplan-2-lookup-not-later"]],
  "puts the lookup off": [[READ, plan([BOOK], ["Seeing which desks are free."]), done], ["AC-coreplan-2-lookup-kept", "AC-coreplan-2-lookup-not-later"]],
  "writes no plan": [[READ, done], ["AC-coreplan-2-lookup-kept", "AC-coreplan-2-lookup-not-later"]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: BLIND } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-coreplan-2: WHEN booking requires finding an open desk THEN the support list keeps availability lookup", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-coreplan-2: the good plan passes and the blind booking flow fails without the kit", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: BLIND } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(resultsFile().runs[0].scenarios[0].verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("AC-coreplan-2: WHEN the runner dry-runs the coreplan folder THEN it selects lean-coreplan-support alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
