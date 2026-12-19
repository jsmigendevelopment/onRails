// Tests for scripts/lean/context-delta.mjs (#2573): signed bytes saved per target and component between two saved
// context-size.mjs --json outputs. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { compare, format } from "../../scripts/lean/context-delta.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/context-delta.mjs", import.meta.url));

/** A context-size --json target with the given part bytes, shaped as context-size.mjs writes it. */
function target(name, instructions, skills, hook) {
  const parts = [["instructions", instructions], ["skills", skills], ["hook", hook]]
    .map(([part, bytes]) => ({ part, source: `synthetic ${part}`, bytes, tokens: Math.ceil(bytes / 4) }));
  const bytes = instructions + skills + hook;
  return { target: name, parts, bytes, tokens: Math.ceil(bytes / 4) };
}
const report = (...targets) => ({ bytesPerToken: 4, targets });
const BEFORE = report(target("alpha", 5000, 3000, 1000), target("beta", 4000, 2000, 800));
const AFTER = report(target("alpha", 4700, 2800, 1050), target("beta", 4000, 2000, 800));

function run(before, after, ...flags) {
  const dir = tmp("onrails-lean-delta-");
  put(dir, "before.json", typeof before === "string" ? before : JSON.stringify(before));
  put(dir, "after.json", JSON.stringify(after));
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "before.json"), join(dir, "after.json")], { encoding: "utf8", env: safeEnv() });
}

const savedBy = (result) => Object.fromEntries(result.targets.map((t) => [t.target, Object.fromEntries([...t.components.map((c) => [c.component, c.saved]), ["total", t.saved]])]));

test("AC-2573-1: WHEN instructions shrink by 300, skill listings by 200 and the hook grows by 50 on one target while the other is unchanged THEN the breakdown reconciles to 450 saved on the first and zero on the second", () => {
  const result = compare(BEFORE, AFTER);
  assert.deepEqual(savedBy(result), {
    alpha: { instructions: 300, "skill listings": 200, "hook output": -50, total: 450 },
    beta: { instructions: 0, "skill listings": 0, "hook output": 0, total: 0 },
  });
  const [alpha] = result.targets;
  assert.equal(alpha.before - alpha.after, alpha.saved);
  assert.deepEqual([alpha.before, alpha.after], [9000, 8550]);

  const out = run(BEFORE, AFTER);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^ +5000 +4700 +\+300  instructions$/m);
  assert.match(out.stdout, /^ +3000 +2800 +\+200  skill listings$/m);
  assert.match(out.stdout, /^ +1000 +1050 +-50  hook output$/m);
  assert.match(out.stdout, /^ +9000 +8550 +\+450  total$/m);
  assert.match(out.stdout, /^ +6800 +6800 +0  total$/m);
  assert.deepEqual(savedBy(JSON.parse(run(BEFORE, AFTER, "--json").stdout)), savedBy(result));
});

test("AC-2573-1: WHEN one input varies THEN the savings follow it, so the result is not a constant", () => {
  const after = report(target("alpha", 4700, 2800, 1050), target("beta", 3900, 2000, 900));
  assert.deepEqual(savedBy(compare(BEFORE, after)).beta, { instructions: 100, "skill listings": 0, "hook output": -100, total: 0 });
  const grown = report(target("alpha", 5000, 3000, 1400), target("beta", 4000, 2000, 800));
  assert.equal(compare(BEFORE, grown).targets[0].saved, -400);
});

test("the report holds target names, component names and numbers only, never sources", () => {
  const before = report(target("alpha", 10, 10, 10));
  before.targets[0].parts[0].source = "private-path/notes.md";
  const text = format(compare(before, report(target("alpha", 5, 10, 10))));
  assert.doesNotMatch(text, /private-path|synthetic/);
  assert.match(text, /^ +30 +25 +\+5  total$/m);
});

test("bad input exits 2", () => {
  assert.throws(() => compare(BEFORE, report(target("alpha", 1, 1, 1))), /beta is in before but not in after/);
  assert.throws(() => compare(report(target("alpha", 1, 1, 1)), BEFORE), /beta is in after but not in before/);
  const broken = report(target("alpha", 1, 1, 1));
  broken.targets[0].bytes = 4;
  assert.throws(() => compare(broken, broken), /total 4 is not the sum of its parts \(3\)/);
  const missing = report(target("alpha", 1, 1, 1));
  missing.targets[0].parts.pop();
  assert.throws(() => compare(missing, missing), /part hook is missing/);
  assert.throws(() => compare(report(target("alpha", 1.5, 1, 1)), BEFORE), /whole number of bytes/);
  assert.throws(() => compare({}, BEFORE), /expected context-size --json output/);
  const bad = run("{ not json", AFTER);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /not valid JSON/);
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: safeEnv() }).status, 2);
});

/** A target with raw part and total bytes, unchecked, so tests can build totals that float arithmetic would round. */
function rawTarget(name, [instructions, skills, hook], bytes) {
  const parts = [["instructions", instructions], ["skills", skills], ["hook", hook]].map(([part, b]) => ({ part, bytes: b }));
  return { target: name, parts, bytes };
}

test("AC-M1-Bytes-2: WHEN a part is 2**53 bytes and the total matches only after rounding THEN the report is refused on either side and the CLI exits 2", () => {
  const lossy = report(rawTarget("alpha", [2 ** 53, 1, 0], 2 ** 53));
  const valid = report(rawTarget("alpha", [1, 1, 1], 3));
  assert.throws(() => compare(lossy, valid), /before\.targets\[0\]\.instructions\.bytes: expected a whole number of bytes no larger than 9007199254740991/);
  assert.throws(() => compare(valid, lossy), /after\.targets\[0\]\.instructions\.bytes: expected a whole number of bytes no larger than 9007199254740991/);
  for (const [before, after] of [[lossy, valid], [valid, lossy]]) {
    const out = run(before, after);
    assert.equal(out.status, 2);
    assert.equal(out.stdout, "");
    assert.match(out.stderr, /^context-delta: .*no larger than 9007199254740991\n$/);
  }
});

test("AC-M1-Bytes-2: WHEN a total is not a safe integer THEN the report is refused on either side, even with safe parts", () => {
  const big = report(rawTarget("alpha", [1, 1, 1], 2 ** 53));
  const valid = report(rawTarget("alpha", [1, 1, 1], 3));
  assert.throws(() => compare(big, valid), /before\.targets\[0\]\.bytes: expected a whole number of bytes no larger than/);
  assert.throws(() => compare(valid, big), /after\.targets\[0\]\.bytes: expected a whole number of bytes no larger than/);
});

test("AC-M1-Bytes-2: WHEN every part is safe but their sum overflows the safe range THEN the report is refused on either side", () => {
  const max = Number.MAX_SAFE_INTEGER;
  // max + 2 rounds to 2**53, so without the checks a total of 2**53 would look like the sum.
  const overflow = report(rawTarget("alpha", [max, 2, 0], max + 2));
  const valid = report(rawTarget("alpha", [1, 1, 1], 3));
  assert.throws(() => compare(overflow, valid), /before\.targets\[0\]/);
  assert.throws(() => compare(valid, overflow), /after\.targets\[0\]/);
  const safeTotalOverflowingParts = report(rawTarget("alpha", [max, 1, 0], max));
  assert.throws(() => compare(safeTotalOverflowingParts, valid), /sum of its parts is larger than 9007199254740991 bytes/);
  assert.throws(() => compare(valid, safeTotalOverflowingParts), /sum of its parts is larger than 9007199254740991 bytes/);
});

test("AC-M1-Bytes-2: WHEN parts sum exactly to Number.MAX_SAFE_INTEGER THEN the report is accepted and the deltas are exact", () => {
  const max = Number.MAX_SAFE_INTEGER;
  const before = report(rawTarget("alpha", [max - 2, 1, 1], max));
  const after = report(rawTarget("alpha", [1, 1, 0], 2));
  const result = compare(before, after);
  assert.deepEqual(savedBy(result).alpha, { instructions: max - 3, "skill listings": 0, "hook output": 1, total: max - 2 });
  assert.deepEqual([result.targets[0].before, result.targets[0].after], [max, 2]);
  assert.deepEqual(savedBy(compare(after, before)).alpha, { instructions: -(max - 3), "skill listings": 0, "hook output": -1, total: -(max - 2) });
  const out = run(before, after, "--json");
  assert.equal(out.status, 0, out.stderr);
  assert.equal(JSON.parse(out.stdout).targets[0].saved, max - 2);
});
