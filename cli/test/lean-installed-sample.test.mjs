// Tests for scripts/lean/installed-sample.mjs (#3060 slice 5): the M1 target across a group of measured projects, read
// from saved context-size.mjs --json reports. Synthetic, anonymous samples only, built here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { classify, format, sample } from "../../scripts/lean/installed-sample.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/installed-sample.mjs", import.meta.url));

/** A context-size --json target of `bytes` total, split across its three parts as context-size.mjs writes it. */
function target(name, bytes) {
  const split = [["instructions", bytes - 2], ["skills", 1], ["hook", 1]];
  const parts = split.map(([part, b]) => ({ part, source: `synthetic ${part}`, bytes: b, tokens: Math.ceil(b / 4) }));
  return { target: name, parts, bytes, tokens: Math.ceil(bytes / 4) };
}
const report = (...targets) => ({ bytesPerToken: 4, targets });

// The AC-1913105-1 sample: one complete project within 8,958 B on both targets, one complete project 20 B over on
// Codex only, and one report that lacks Codex.
const WITHIN = report(target("claude-code", 8958), target("codex", 8000));
const OVER = report(target("claude-code", 8900), target("codex", 8978));
const NO_CODEX = report(target("claude-code", 7000));

function run(inputs, ...flags) {
  const dir = tmp("onrails-lean-sample-");
  const files = inputs.map((input, i) => {
    if (input === null) return join(dir, `absent-${i}.json`);
    put(dir, `p${i}.json`, typeof input === "string" ? input : JSON.stringify(input));
    return join(dir, `p${i}.json`);
  });
  return { dir, out: spawnSync(process.execPath, [SCRIPT, ...flags, ...files], { encoding: "utf8", env: safeEnv() }) };
}

test("AC-1913105-1: WHEN two reports are complete and one lacks Codex THEN one within, one over, one incomplete, 20 B largest excess", () => {
  const result = sample([WITHIN, OVER, NO_CODEX]);
  assert.deepEqual(
    { projects: result.projects, measured: result.measured, within: result.within, over: result.over, incomplete: result.incomplete, largestExcess: result.largestExcess },
    { projects: 3, measured: 2, within: 1, over: 1, incomplete: 1, largestExcess: 20 },
  );
  assert.deepEqual(result.rows.map((p) => [p.project, p.status, p.excess]), [
    ["project 1", "within", 0],
    ["project 2", "over", 20],
    ["project 3", "unavailable", null],
  ]);
  assert.deepEqual(result.rows[1].over, [{ target: "codex", toCut: 20 }]);
  assert.equal(result.rows[2].reason, "codex missing");

  const { dir, out } = run([WITHIN, OVER, NO_CODEX]);
  assert.equal(out.status, 1, out.stderr);
  assert.match(out.stdout, /^project 1: within on every target$/m);
  assert.match(out.stdout, /^project 2: over by 20 B \(codex \+20 B\)$/m);
  assert.match(out.stdout, /^project 3: incomplete, unavailable \(codex missing\)$/m);
  assert.match(out.stdout, /^within: 1  over: 1  incomplete: 1$/m);
  assert.match(out.stdout, /^measured: 2 of 3 /m);
  assert.match(out.stdout, /^largest measured excess: 20 B$/m);
  // Anonymous: no file path or name leaks into the report.
  assert.equal(out.stdout.includes(dir), false);
  assert.doesNotMatch(out.stdout, /p\d\.json/);

  const json = JSON.parse(run([WITHIN, OVER, NO_CODEX], "--json").out.stdout);
  assert.deepEqual(json, JSON.parse(JSON.stringify(result)));
});

test("AC-1913105-1: WHEN every project is complete THEN the exit is 0 and the excess is the largest over any target", () => {
  const result = sample([WITHIN, OVER, report(target("claude-code", 9000), target("codex", 8958))]);
  assert.deepEqual([result.within, result.over, result.incomplete, result.largestExcess], [1, 2, 0, 42]);
  const { out } = run([WITHIN, OVER]);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^within: 1  over: 1  incomplete: 0$/m);
});

test("AC-1913105-2: WHEN the required evidence is absent THEN the project is unavailable and out of the measured denominator", () => {
  // Missing target, malformed count, wrong shape, no report at all: each is unavailable, never within.
  const malformed = report(target("claude-code", 100), { ...target("codex", 100), bytes: 99 });
  assert.equal(classify(NO_CODEX).status, "unavailable");
  assert.match(classify(malformed).reason, /^codex malformed$/);
  assert.deepEqual(classify({ nope: true }), { status: "unavailable", excess: null, over: [], reason: "not context-size --json output" });
  assert.equal(classify(null).status, "unavailable");

  const result = sample([NO_CODEX, malformed]);
  assert.deepEqual([result.measured, result.within, result.over, result.incomplete, result.largestExcess], [0, 0, 0, 2, null]);
  assert.match(format(result), /^largest measured excess: none measured$/m);

  const { out } = run([WITHIN, null, "{not json"]);
  assert.equal(out.status, 1, out.stderr);
  assert.match(out.stdout, /^project 2: incomplete, unavailable \(input file not found\)$/m);
  assert.match(out.stdout, /^project 3: incomplete, unavailable \(input is not valid JSON\)$/m);
  assert.match(out.stdout, /^within: 1  over: 0  incomplete: 2$/m);
  assert.match(out.stdout, /^measured: 1 of 3 /m);
  assert.match(out.stdout, /^largest measured excess: 0 B$/m);
});

test("bad arguments exit 2 with usage", () => {
  const none = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: safeEnv() });
  assert.equal(none.status, 2);
  assert.match(none.stderr, /^usage: installed-sample\.mjs/);
  const flag = spawnSync(process.execPath, [SCRIPT, "--bogus", "x.json"], { encoding: "utf8", env: safeEnv() });
  assert.equal(flag.status, 2);
});
