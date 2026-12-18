// Tests for scripts/lean/m1-remaining.mjs (#2539): per-target startup bytes against the 8,958 B M1 limit, read from a
// saved context-size.mjs --json output. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { EXPECTED, M1_LIMIT, format, remaining } from "../../scripts/lean/m1-remaining.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/m1-remaining.mjs", import.meta.url));

/** A context-size --json target of `bytes` total, split across its three parts as context-size.mjs writes it. */
function target(name, bytes) {
  const split = [["instructions", bytes - 2], ["skills", 1], ["hook", 1]];
  const parts = split.map(([part, b]) => ({ part, source: `synthetic ${part}`, bytes: b, tokens: Math.ceil(b / 4) }));
  return { target: name, parts, bytes, tokens: Math.ceil(bytes / 4) };
}
const report = (...targets) => ({ bytesPerToken: 4, targets });

function run(input, ...flags) {
  const dir = tmp("onrails-lean-m1-");
  put(dir, "in.json", typeof input === "string" ? input : JSON.stringify(input));
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "in.json")], { encoding: "utf8", env: safeEnv() });
}

const rows = (result) => Object.fromEntries(result.targets.map((t) => [t.target, [t.status, t.bytes, t.toCut]]));

test("the limit is docs/lean-core.md's 8,958 B and the expected targets are context-size.mjs's", () => {
  assert.equal(M1_LIMIT, 8958);
  assert.deepEqual(EXPECTED, ["claude-code", "codex"]);
});

test("AC-2539-2: WHEN a target is exactly 8,958 B THEN it passes, and WHEN it is 8,959 B THEN it fails by one", () => {
  const result = remaining(report(target("claude-code", 8958), target("codex", 8959)));
  assert.deepEqual(rows(result), { "claude-code": ["pass", 8958, 0], codex: ["fail", 8959, 1] });
  assert.equal(result.complete, true);
  assert.equal(result.allPass, false);

  const out = run(report(target("claude-code", 8958), target("codex", 8959)));
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^ +8958 +8958 +0  PASS       claude-code$/m);
  assert.match(out.stdout, /^ +8959 +8958 +1  FAIL       codex$/m);
  assert.match(out.stdout, /^1 of 2 targets pass\.$/m);
});

test("AC-2539-2: WHEN only one target passes THEN the mixed result shows bytes left to cut on the other", () => {
  const result = remaining(report(target("claude-code", 13310), target("codex", 7000)));
  assert.deepEqual(rows(result), { "claude-code": ["fail", 13310, 4352], codex: ["pass", 7000, 0] });
  assert.equal(result.allPass, false);
  const all = remaining(report(target("claude-code", 100), target("codex", 8958)));
  assert.equal(all.allPass, true);
  assert.match(format(all), /^2 of 2 targets pass\.$/m);
  const json = JSON.parse(run(report(target("claude-code", 13310), target("codex", 7000)), "--json").stdout);
  assert.deepEqual(rows(json), rows(result));
});

test("AC-2539-1: WHEN a target is missing THEN it is reported as missing, never as zero bytes, and the exit is 1", () => {
  const result = remaining(report(target("codex", 9000)));
  assert.deepEqual(rows(result), { "claude-code": ["missing", null, null], codex: ["fail", 9000, 42] });
  assert.equal(result.complete, false);
  assert.equal(result.allPass, false);
  const out = run(report(target("codex", 9000)));
  assert.equal(out.status, 1);
  assert.match(out.stdout, /^ +\? +8958 +\?  MISSING    claude-code \(not in the input\)$/m);
  assert.match(out.stdout, /^Incomplete: a target is missing or malformed/m);
  assert.doesNotMatch(out.stdout, /PASS/);
});

test("AC-2539-1: WHEN a count is malformed THEN it is reported as malformed, never as zero bytes, and the exit is 1", () => {
  const cases = [
    [{ ...target("codex", 1), bytes: "12" }, /bytes "12" is not a whole number/],
    [{ ...target("codex", 1), bytes: -5 }, /bytes -5 is not a whole number/],
    [{ ...target("codex", 1), bytes: 1.5 }, /bytes 1.5 is not a whole number/],
    [{ target: "codex", parts: [] }, /bytes null is not a whole number/],
    [{ ...target("codex", 100), bytes: 99 }, /total 99 is not the sum of its parts \(100\)/],
  ];
  for (const [codex, reason] of cases) {
    const t = remaining(report(target("claude-code", 10), codex)).targets.find((x) => x.target === "codex");
    assert.equal(t.status, "malformed");
    assert.equal(t.bytes, null);
    assert.equal(t.passes, null);
    assert.match(t.reason, reason);
  }
  const out = run(report(target("claude-code", 10), { ...target("codex", 1), bytes: 0.5 }));
  assert.equal(out.status, 1);
  assert.match(out.stdout, /MALFORMED  codex/);
});

test("the report holds target names and numbers only, never sources", () => {
  const input = report(target("claude-code", 10), target("codex", 10));
  input.targets[0].parts[0].source = "private-path/notes.md";
  assert.doesNotMatch(format(remaining(input)), /private-path|synthetic/);
});

test("bad input exits 2", () => {
  assert.throws(() => remaining({}), /expected context-size --json output/);
  assert.throws(() => remaining(report(target("codex", 1), target("codex", 2))), /codex is listed twice/);
  assert.throws(() => remaining(report({ bytes: 1 })), /expected a nonempty string/);
  const bad = run("{ not json");
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /not valid JSON/);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--bogus"], { encoding: "utf8", env: safeEnv() }).status, 2);
});

test("stdin input works the same as a file", () => {
  const input = JSON.stringify(report(target("claude-code", 8958), target("codex", 8959)));
  const out = spawnSync(process.execPath, [SCRIPT], { input, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /FAIL       codex/);
});
