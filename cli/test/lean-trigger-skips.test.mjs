// #3091 slice 3: scripts/lean/trigger-skips.mjs separates a missed selection (a completed run that chose no skill) from a
// missing run (a failed launch or absent evidence), which is unavailable and never scored as a miss.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { parseResults, skips } from "../../scripts/lean/trigger-skips.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/trigger-skips.mjs", import.meta.url));
const NAMES = ["build", "coordinate", "qa"];
const SECRET_PROMPT = "synthetic prompt text that must never be printed";

/** Synthetic sample: a completed run with no skill, a failed launch, and a completed run with the expected skill. */
const SAMPLE = [
  { id: "case-01", outcome: "completed", expected: "build", chosen: null, prompt: SECRET_PROMPT },
  { id: "case-02", outcome: "failed", expected: "build", prompt: SECRET_PROMPT },
  { id: "case-03", outcome: "completed", expected: "qa", chosen: "qa", prompt: SECRET_PROMPT },
];
/** The same sample plus one case missing an input: completed, but no `chosen` field was recorded at all. */
const WITH_MISSING = [...SAMPLE, { id: "case-04", outcome: "completed", expected: "build", prompt: SECRET_PROMPT }];

/** A skills folder holding only `NAMES`, so the counts don't move when the kit adds a skill. */
function skillsDir() {
  const dir = tmp("onrails-skips-skills-");
  for (const n of NAMES) mkdirSync(join(dir, n));
  return dir;
}

function resultsFile(content) {
  const file = join(tmp("onrails-skips-in-"), "results.json");
  writeFileSync(file, content);
  return file;
}

const run = (args) => spawnSync(process.execPath, [SCRIPT, "--skills", skillsDir(), ...args], { encoding: "utf8", env: safeEnv() });

test("AC-1913213-1: a completed run with no skill, a failed launch and a matching run count one missed and one matching of two completed, plus one unavailable", () => {
  const res = run([resultsFile(JSON.stringify(SAMPLE))]);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^Trigger skips from 2 completed cases \(1 unavailable, not scored\)\.$/m);
  assert.match(res.stdout, /^Matching: 1 of 2$/m);
  assert.match(res.stdout, /^Missed \(completed, no skill chosen\): 1 of 2$/m);
  assert.match(res.stdout, /^Unavailable: 1 \(1 run not completed, 0 missing evidence\)$/m);
  assert.doesNotMatch(res.stdout, /synthetic prompt|case-\d/);
});

test("exact counts, with one case missing an input", () => {
  assert.deepEqual(skips(SAMPLE, NAMES), {
    measured: 2, matching: 1, missed: 1, elsewhere: 0, unknown: 0, unavailable: 1, notCompleted: 1, missingEvidence: 0,
  });
  assert.deepEqual(skips(WITH_MISSING, NAMES), {
    measured: 2, matching: 1, missed: 1, elsewhere: 0, unknown: 0, unavailable: 2, notCompleted: 1, missingEvidence: 1,
  });
});

test("a completed run that chose another skill is routed elsewhere, kept apart from a missed choice", () => {
  const r = skips([
    { id: "a", outcome: "completed", expected: "build", chosen: "coordinate" },
    { id: "b", outcome: "completed", expected: "build", chosen: "made-up-skill" },
  ], NAMES);
  assert.deepEqual(r, { measured: 2, matching: 0, missed: 0, elsewhere: 1, unknown: 1, unavailable: 0, notCompleted: 0, missingEvidence: 0 });
  const res = run([resultsFile(JSON.stringify([{ id: "b", outcome: "completed", expected: "build", chosen: "made-up-skill" }]))]);
  assert.equal(res.status, 0, res.stderr);
  assert.doesNotMatch(res.stdout, /made-up-skill/);
});

test("AC-1913213-2: absent evidence is unavailable and out of the measured denominator, never a miss", () => {
  const res = run(["--json", resultsFile(JSON.stringify({ cases: WITH_MISSING }))]);
  assert.equal(res.status, 0, res.stderr);
  const r = JSON.parse(res.stdout);
  assert.equal(r.measured, 2);
  assert.equal(r.missed, 1);
  assert.equal(r.unavailable, 2);
  assert.equal(r.matching + r.missed + r.elsewhere + r.unknown, r.measured);
  const ok = { id: "x", outcome: "completed", expected: "build", chosen: null };
  for (const c of [
    { ...ok, outcome: undefined },
    { ...ok, outcome: "failed" },
    { ...ok, outcome: "timeout" },
    { id: "x", outcome: "completed", expected: "build" },
    { ...ok, chosen: "" },
    { ...ok, chosen: " " },
    { ...ok, expected: undefined },
    { ...ok, id: undefined },
    null,
  ]) {
    const r1 = skips([c], NAMES);
    assert.equal(r1.measured, 0, JSON.stringify(c));
    assert.equal(r1.missed + r1.matching, 0);
    assert.equal(r1.unavailable, 1);
  }
});

test("only unavailable evidence: nothing measured, nothing credited or missed", () => {
  const res = run([resultsFile(JSON.stringify([{ id: "a", outcome: "failed", expected: "build" }, { id: "b", expected: "qa", chosen: null }]))]);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^Trigger skips from 0 completed cases \(2 unavailable, not scored\)\.$/m);
  assert.match(res.stdout, /^Missed \(completed, no skill chosen\): 0 of 0$/m);
  assert.match(res.stdout, /^Unavailable: 2 \(1 run not completed, 1 missing evidence\)$/m);
});

test("JSON Lines input reads the same as a JSON array", () => {
  assert.deepEqual(parseResults(SAMPLE.map((c) => JSON.stringify(c)).join("\n")), SAMPLE);
});

test("usage and input errors exit 2 without printing input text", () => {
  assert.equal(run([]).status, 2);
  assert.equal(run(["--bogus", resultsFile("[]")]).status, 2);
  assert.equal(run([resultsFile("[]"), resultsFile("[]")]).status, 2);
  assert.equal(run([resultsFile(`{"cases": 1}`)]).status, 2);
  assert.equal(run([resultsFile(JSON.stringify([SAMPLE[0], SAMPLE[0]]))]).status, 2);
  const missing = run([join(tmp("onrails-skips-none-"), "nope.json")]);
  assert.equal(missing.status, 2);
  assert.doesNotMatch(missing.stderr, /nope/);
});
