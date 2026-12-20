// #3091 slice 1: scripts/lean/trigger-pairs.mjs pairs two saved evaluations of the same sample by case ID and host,
// counts retained and changed choices, and leaves a case with no recorded choice unavailable and out of the denominator.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { pairs, parseResults } from "../../scripts/lean/trigger-pairs.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/trigger-pairs.mjs", import.meta.url));
const NAMES = ["build", "coordinate", "qa"];
const SECRET_PROMPT = "synthetic prompt text that must never be printed";
const EXPECTED = ["build", "coordinate", "qa"];

/** Synthetic sample: 20 cases on one host, all matched before; after, 19 still match and case 20 routes elsewhere.
 * Case 21 has a recorded choice before but none after: the missing input. */
const id = (i) => `case-${String(i).padStart(2, "0")}`;
const BEFORE = Array.from({ length: 21 }, (_, i) => {
  const expected = EXPECTED[i % 3];
  return { id: id(i + 1), host: "claude", expected, chosen: expected, prompt: SECRET_PROMPT };
});
const AFTER = BEFORE.map((c, i) => {
  if (i === 19) return { ...c, chosen: c.expected === "build" ? "coordinate" : "build" };
  if (i === 20) return { id: c.id, host: c.host, expected: c.expected, prompt: SECRET_PROMPT };
  return { ...c };
});

/** A skills folder holding only `NAMES`, so the counts don't move when the kit adds a skill. */
function skillsDir() {
  const dir = tmp("onrails-pairs-skills-");
  for (const n of NAMES) mkdirSync(join(dir, n));
  return dir;
}

function resultsFile(content) {
  const file = join(tmp("onrails-pairs-in-"), "results.json");
  writeFileSync(file, content);
  return file;
}

const run = (args) => spawnSync(process.execPath, [SCRIPT, "--skills", skillsDir(), ...args], { encoding: "utf8", env: safeEnv() });
const files = (b, a) => [resultsFile(JSON.stringify(b)), resultsFile(JSON.stringify(a))];

test("AC-1913211-1: 20 cases, 19 matching before and after and one routed elsewhere count 19 retained and one changed", () => {
  const res = run(files(BEFORE, AFTER));
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^Trigger pairs from 20 measured cases \(1 unavailable, not scored\)\.$/m);
  assert.match(res.stdout, /^Retained: 19$/m);
  assert.match(res.stdout, /^Changed: 1$/m);
  assert.doesNotMatch(res.stdout, /synthetic prompt|case-\d|claude/);
});

test("exact counts: pairs matched by case ID and host, only recorded choices scored", () => {
  assert.deepEqual(pairs(BEFORE, AFTER, NAMES), {
    measured: 20, retained: 19, changed: 1, gained: 0, missed: 0, unknown: 0, unavailable: 1,
  });
});

test("the same case ID on another host is its own pair, never credited from the first host", () => {
  const before = [{ id: "a", host: "claude", expected: "build", chosen: "build" }, { id: "a", host: "codex", expected: "build", chosen: "build" }];
  const after = [{ id: "a", host: "claude", expected: "build", chosen: "build" }, { id: "a", host: "codex", expected: "build", chosen: "qa" }];
  assert.deepEqual(pairs(before, after, NAMES), { measured: 2, retained: 1, changed: 1, gained: 0, missed: 0, unknown: 0, unavailable: 0 });
  const onlyBefore = [...before, { id: "b", host: "codex", expected: "qa", chosen: "qa" }];
  assert.equal(pairs(onlyBefore, after, NAMES).unavailable, 1);
});

test("gained, still missed and unknown names are kept apart from retained and changed", () => {
  const before = [
    { id: "g", host: "h", expected: "build", chosen: "qa" },
    { id: "m", host: "h", expected: "build", chosen: "qa" },
    { id: "u", host: "h", expected: "build", chosen: "build" },
  ];
  const after = [
    { id: "g", host: "h", expected: "build", chosen: "build" },
    { id: "m", host: "h", expected: "build", chosen: "coordinate" },
    { id: "u", host: "h", expected: "build", chosen: "made-up-skill" },
  ];
  assert.deepEqual(pairs(before, after, NAMES), { measured: 3, retained: 0, changed: 0, gained: 1, missed: 1, unknown: 1, unavailable: 0 });
  const res = run(files(before, after));
  assert.equal(res.status, 0, res.stderr);
  assert.doesNotMatch(res.stdout, /made-up-skill/);
});

test("AC-1913211-2: a case with no recorded choice is unavailable and out of the measured denominator", () => {
  const res = run(["--json", ...files({ cases: BEFORE }, { cases: AFTER })]);
  assert.equal(res.status, 0, res.stderr);
  const r = JSON.parse(res.stdout);
  assert.equal(r.unavailable, 1);
  assert.equal(r.measured, 20);
  assert.equal(r.retained + r.changed + r.gained + r.missed + r.unknown, r.measured);
  const ok = { id: "x", host: "h", expected: "build", chosen: "build" };
  for (const [b, a] of [
    [ok, { id: "x", host: "h", expected: "build" }],
    [ok, { ...ok, chosen: null }],
    [{ ...ok, chosen: " " }, ok],
    [ok, { ...ok, expected: "qa" }],
    [{ ...ok, expected: undefined }, { ...ok, expected: undefined }],
    [ok, null],
    [{ ...ok, host: undefined }, ok],
  ]) {
    const r1 = pairs([b], [a].filter((v) => v !== null), NAMES);
    assert.equal(r1.measured, 0);
    assert.equal(r1.retained + r1.changed, 0);
    assert.ok(r1.unavailable >= 1);
  }
});

test("only unavailable evidence: nothing measured, nothing credited", () => {
  const res = run(files([{ id: "a", host: "h", expected: "build", chosen: "build" }], [{ id: "a", host: "h", expected: "build" }]));
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^Trigger pairs from 0 measured cases \(1 unavailable, not scored\)\.$/m);
  assert.match(res.stdout, /^Retained: 0$/m);
});

test("JSON Lines input reads the same as a JSON array", () => {
  const lines = BEFORE.map((c) => JSON.stringify(c)).join("\n");
  assert.deepEqual(parseResults(lines), BEFORE);
});

test("usage and input errors exit 2 without printing input text", () => {
  assert.equal(run([]).status, 2);
  assert.equal(run([resultsFile("[]")]).status, 2);
  assert.equal(run(["--bogus", "x", "y"]).status, 2);
  assert.equal(run([resultsFile(`{"cases": 1}`), resultsFile("[]")]).status, 2);
  const dup = { id: "a", host: "h", expected: "build", chosen: "build" };
  const repeated = run(files([dup, dup], [dup]));
  assert.equal(repeated.status, 2);
  const missing = run([join(tmp("onrails-pairs-none-"), "nope.json"), resultsFile("[]")]);
  assert.equal(missing.status, 2);
  assert.doesNotMatch(missing.stderr, /nope/);
});
