// #3091 slice 4: scripts/lean/trigger-confusion.mjs counts confusions between kit skills by direction, keeps correct
// selections apart, and leaves a case with no recorded choice unavailable and out of the measured denominator.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { confusion, parseResults } from "../../scripts/lean/trigger-confusion.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/trigger-confusion.mjs", import.meta.url));
const NAMES = ["build", "coordinate", "qa"];
const SECRET_PROMPT = "synthetic prompt text that must never be printed";

/** Synthetic sample: two build cases routed to coordinate, one coordinate case routed to build, three correct, one
 * unknown name, and one case with no recorded choice. */
const CASES = [
  { id: "c1", expected: "build", chosen: "coordinate", prompt: SECRET_PROMPT },
  { id: "c2", expected: "build", chosen: "coordinate", prompt: SECRET_PROMPT },
  { id: "c3", expected: "coordinate", chosen: "build", prompt: SECRET_PROMPT },
  { id: "c4", expected: "build", chosen: "build", prompt: SECRET_PROMPT },
  { id: "c5", expected: "coordinate", chosen: "coordinate", prompt: SECRET_PROMPT },
  { id: "c6", expected: "qa", chosen: "qa", prompt: SECRET_PROMPT },
  { id: "c7", expected: "build", chosen: "made-up-skill", prompt: SECRET_PROMPT },
  { id: "c8", expected: "coordinate", prompt: SECRET_PROMPT },
];

/** A skills folder holding only `NAMES`, so the counts don't move when the kit adds a skill. */
function skillsDir() {
  const dir = tmp("onrails-confusion-skills-");
  for (const n of NAMES) mkdirSync(join(dir, n));
  return dir;
}

function resultsFile(content) {
  const file = join(tmp("onrails-confusion-in-"), "results.json");
  writeFileSync(file, content);
  return file;
}

const run = (args) => spawnSync(process.execPath, [SCRIPT, "--skills", skillsDir(), ...args], { encoding: "utf8", env: safeEnv() });

test("AC-1913214-1: two build cases routed to coordinate and one coordinate case routed to build, both directions", () => {
  const res = run([resultsFile(JSON.stringify(CASES))]);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^\| build \| coordinate \| 2 \|$/m);
  assert.match(res.stdout, /^\| coordinate \| build \| 1 \|$/m);
  assert.match(res.stdout, /^Correct selections: 3$/m);
  assert.match(res.stdout, /^- build: 1$/m);
  assert.match(res.stdout, /^- coordinate: 1$/m);
  assert.match(res.stdout, /^- qa: 1$/m);
  assert.match(res.stdout, /^Unknown name \(not a kit skill\): 1$/m);
  assert.doesNotMatch(res.stdout, /synthetic prompt|made-up-skill/);
});

test("exact counts: confusions by direction, correct apart, unknown names unnamed", () => {
  assert.deepEqual(confusion(CASES, NAMES), {
    measured: 7,
    correct: { build: 1, coordinate: 1, qa: 1 },
    confused: [
      { expected: "build", chosen: "coordinate", count: 2 },
      { expected: "coordinate", chosen: "build", count: 1 },
    ],
    unknown: 1,
    unavailable: 1,
  });
});

test("AC-1913214-2: a case with no recorded choice is unavailable and out of the measured denominator", () => {
  const res = run(["--json", resultsFile(JSON.stringify({ cases: CASES }))]);
  assert.equal(res.status, 0, res.stderr);
  const r = JSON.parse(res.stdout);
  assert.equal(r.unavailable, 1);
  assert.equal(r.measured, 7);
  assert.equal(CASES.length, r.measured + r.unavailable);
  for (const missing of [{ id: "x", expected: "build" }, { id: "x", expected: "build", chosen: null }, { id: "x", expected: "build", chosen: " " }, { id: "x", chosen: "build" }, null]) {
    assert.deepEqual(confusion([missing], NAMES), { measured: 0, correct: {}, confused: [], unknown: 0, unavailable: 1 });
  }
});

test("only unavailable evidence: nothing measured, nothing credited", () => {
  const res = run([resultsFile(JSON.stringify([{ id: "a", expected: "build" }]))]);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^Trigger confusion from 0 measured cases \(1 unavailable, not scored\)\.$/m);
  assert.match(res.stdout, /^Correct selections: 0$/m);
});

test("JSON Lines input reads the same as a JSON array", () => {
  const lines = CASES.map((c) => JSON.stringify(c)).join("\n");
  assert.deepEqual(parseResults(lines), CASES);
});

test("usage and input errors exit 2 without printing input text", () => {
  assert.equal(run([]).status, 2);
  assert.equal(run(["--bogus", "x"]).status, 2);
  const bad = run([resultsFile(`{"cases": 1}`)]);
  assert.equal(bad.status, 2);
  const missing = run([join(tmp("onrails-confusion-none-"), "nope.json")]);
  assert.equal(missing.status, 2);
  assert.doesNotMatch(missing.stderr, /nope/);
});
