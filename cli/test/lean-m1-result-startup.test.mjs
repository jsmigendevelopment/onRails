// Tests for scripts/lean/result-startup.mjs (#3101 slice 1): both startup targets against the 8,958 B M1 limit and the
// recorded baseline, read from a saved context-size.mjs --json output. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { BASELINE, M1_REDUCTION_PCT, format, resultStartup } from "../../scripts/lean/result-startup.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/result-startup.mjs", import.meta.url));

/** A context-size --json target of `bytes` total, split across its three parts as context-size.mjs writes it. */
function target(name, bytes) {
  const split = [["instructions", bytes - 2], ["skills", 1], ["hook", 1]];
  const parts = split.map(([part, b]) => ({ part, source: `synthetic ${part}`, bytes: b, tokens: Math.ceil(b / 4) }));
  return { target: name, parts, bytes, tokens: Math.ceil(bytes / 4) };
}
const report = (...targets) => ({ bytesPerToken: 4, targets });

function run(input, ...flags) {
  const dir = tmp("onrails-lean-result-startup-");
  put(dir, "in.json", typeof input === "string" ? input : JSON.stringify(input));
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "in.json")], { encoding: "utf8", env: safeEnv() });
}

const rows = (result) => Object.fromEntries(result.targets.map((t) =>
  [t.target, [t.status, t.bytes, t.baseline, t.toCut, t.belowBaselinePct]]));

test("the baseline is docs/lean-core.md's recorded table and the M1 cut is 40%", () => {
  assert.deepEqual(BASELINE, { "claude-code": 14930, codex: 14929 });
  assert.equal(M1_REDUCTION_PCT, 40);
});

test("AC-12-1: WHEN context-size JSON reports 9444 and 9443 bytes THEN 486 and 485 bytes are still to cut against 8958, each with its own baseline percentage", () => {
  const input = report(target("claude-code", 9444), target("codex", 9443));
  const result = resultStartup(input);
  assert.equal(result.limit, 8958);
  assert.deepEqual(rows(result), {
    "claude-code": ["fail", 9444, 14930, 486, 36.74],
    codex: ["fail", 9443, 14929, 485, 36.75],
  });
  assert.equal(result.complete, true);
  assert.equal(result.allPass, false);
  assert.equal(result.passing, 0);
  assert.equal(result.measured, 2);
  // No averaging across clients: no combined bytes or percentage anywhere in the result.
  assert.deepEqual(Object.keys(result).sort(), ["allPass", "complete", "limit", "measured", "passing", "reductionTargetPct", "targets"]);

  const out = run(input, "--json");
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(rows(JSON.parse(out.stdout)), rows(result));

  const text = run(input);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^ +9444 +14930 +8958 +486 +36\.74% +FAIL +claude-code$/m);
  assert.match(text.stdout, /^ +9443 +14929 +8958 +485 +36\.75% +FAIL +codex$/m);
  assert.match(text.stdout, /^0 of 2 targets pass\.$/m);
  assert.doesNotMatch(text.stdout, /average|mean/i);
});

test("AC-12-1: WHEN both targets are at or under 8958 THEN nothing is left to cut and each shows at least 40% below its own baseline", () => {
  const result = resultStartup(report(target("claude-code", 8958), target("codex", 7000)));
  assert.deepEqual(rows(result), {
    "claude-code": ["pass", 8958, 14930, 0, 40],
    codex: ["pass", 7000, 14929, 0, 53.11],
  });
  assert.equal(result.allPass, true);
  assert.equal(result.passing, 2);
  assert.match(format(result), /^2 of 2 targets pass\.$/m);
  assert.equal(run(report(target("claude-code", 8958), target("codex", 7000))).status, 0);
});

test("AC-12-1: WHEN the input is empty THEN it is never counted as success", () => {
  const none = resultStartup(report());
  assert.deepEqual(rows(none), {
    "claude-code": ["missing", null, 14930, null, null],
    codex: ["missing", null, 14929, null, null],
  });
  assert.equal(none.complete, false);
  assert.equal(none.allPass, false);
  assert.equal(none.measured, 0);
  const out = run(report());
  assert.equal(out.status, 1);
  assert.match(out.stdout, /^Incomplete: a target is missing or malformed/m);
  assert.doesNotMatch(out.stdout, /PASS|targets pass/);

  const blank = run("");
  assert.equal(blank.status, 2);
  assert.match(blank.stderr, /not valid JSON/);
  assert.equal(run({}).status, 2);
});

test("AC-12-1: WHEN one target is missing or malformed THEN it has no percentage and the exit is 1", () => {
  const result = resultStartup(report(target("codex", 9000), { ...target("claude-code", 10), bytes: "10" }));
  assert.deepEqual(rows(result), {
    "claude-code": ["malformed", null, 14930, null, null],
    codex: ["fail", 9000, 14929, 42, 39.71],
  });
  assert.equal(result.complete, false);
  assert.equal(run(report(target("codex", 9000))).status, 1);
});

test("AC-12-1: WHEN a target has no recorded baseline THEN its percentage is unmeasured, not zero", () => {
  const result = resultStartup(report(target("claude-code", 9444), target("codex", 9443), target("other", 100)));
  assert.deepEqual(rows(result).other, ["pass", 100, null, 0, null]);
  assert.match(format(result), /^ +100 +\? +8958 +0 +\? +PASS +other$/m);
});

test("the report holds target names and numbers only, never sources", () => {
  const input = report(target("claude-code", 10), target("codex", 10));
  input.targets[0].parts[0].source = "private-path/notes.md";
  assert.doesNotMatch(format(resultStartup(input)), /private-path|synthetic/);
  assert.doesNotMatch(run(input, "--json").stdout, /private-path|synthetic|source/);
});

test("bad arguments exit 2, and stdin works the same as a file", () => {
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--bogus"], { encoding: "utf8", env: safeEnv() }).status, 2);
  const input = JSON.stringify(report(target("claude-code", 9444), target("codex", 9443)));
  const out = spawnSync(process.execPath, [SCRIPT, "--json"], { input, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(JSON.parse(out.stdout).targets[0].toCut, 486);
});
