// Tests for scripts/lean/result-bundle.mjs (#3101 slice 5): a saved bundled-context.mjs --json result against a saved
// context-size.mjs --json output of the checkout, per target. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { format, resultBundle } from "../../scripts/lean/result-bundle.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/result-bundle.mjs", import.meta.url));

/** A context-size --json target of `bytes` total, split across its three parts as context-size.mjs writes it. */
function sized(name, bytes) {
  const split = [["instructions", bytes - 2], ["skills", 1], ["hook", 1]];
  const parts = split.map(([part, b]) => ({ part, source: `synthetic ${part}`, bytes: b, tokens: Math.ceil(b / 4) }));
  return { target: name, parts, bytes, tokens: Math.ceil(bytes / 4) };
}
const checkout = (...targets) => ({ bytesPerToken: 4, targets });

/** A bundled-context --json target: the bundle at `bundleBytes`, compared against a source of `sourceBytes`. */
function bundledTarget(name, bundleBytes, { sourceBytes = bundleBytes, complete = true } = {}) {
  const difference = complete ? bundleBytes - sourceBytes : null;
  return {
    target: name,
    status: !complete ? "incomplete" : difference === 0 ? "same" : "differs",
    complete,
    sourceBytes,
    bundleBytes,
    difference,
    savingsMissing: 0,
    parts: [{ part: "instructions", sourceBytes, bundleBytes, complete, difference, missingFromSource: [], missingFromBundle: complete ? [] : ["private-path/AGENTS.md"] }],
  };
}
const bundled = (...targets) => ({
  source: "/private-path/source",
  bundle: "/private-path/source/plugin/cli/kit/files/core",
  note: "Checked-in files only, not proof of what an install supplies.",
  complete: targets.every((t) => t.complete),
  targets,
});

function run(bundle, size, ...flags) {
  const dir = tmp("onrails-lean-result-bundle-");
  const text = (v) => (typeof v === "string" ? v : JSON.stringify(v));
  put(dir, "bundle.json", text(bundle));
  put(dir, "size.json", text(size));
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "bundle.json"), join(dir, "size.json")], { encoding: "utf8", env: safeEnv() });
}

const rows = (result) => Object.fromEntries(result.targets.map((t) =>
  [t.target, [t.status, t.checkoutBytes, t.bundleBytes, t.difference]]));
const counts = ({ total, compared, matching, differing, absent, malformed }) => ({ total, compared, matching, differing, absent, malformed });

test("AC-12-5: WHEN the saved bundle and the checkout disagree on one client by 100 bytes THEN that client and its signed difference are identified", () => {
  const b = bundled(bundledTarget("claude-code", 9544, { sourceBytes: 9444 }), bundledTarget("codex", 9443));
  const c = checkout(sized("claude-code", 9444), sized("codex", 9443));
  const result = resultBundle(b, c);
  assert.deepEqual(rows(result), {
    "claude-code": ["differs", 9444, 9544, 100],
    codex: ["match", 9443, 9443, 0],
  });
  assert.deepEqual(counts(result), { total: 2, compared: 2, matching: 1, differing: 1, absent: 0, malformed: 0 });
  assert.equal(result.complete, true);
  assert.equal(result.allMatch, false);
  // No averaging or summing across clients.
  assert.deepEqual(Object.keys(result).sort(), ["absent", "allMatch", "compared", "complete", "differing", "malformed", "matching", "targets", "total"]);

  // The sign follows bundled-context.mjs: bundle minus checkout, so a smaller kit is negative.
  const smaller = resultBundle(bundled(bundledTarget("claude-code", 9344), bundledTarget("codex", 9443)), c);
  assert.deepEqual(rows(smaller)["claude-code"], ["differs", 9444, 9344, -100]);

  const out = run(b, c, "--json");
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(rows(JSON.parse(out.stdout)), rows(result));

  const text = run(b, c);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^ +9444 +9544 +\+100 +DIFFERS +claude-code$/m);
  assert.match(text.stdout, /^ +9443 +9443 +0 +MATCH +codex$/m);
  assert.match(text.stdout, /^1 of 2 targets match; 1 differ\.$/m);
  assert.doesNotMatch(text.stdout, /average|mean/i);
});

test("AC-12-5: WHEN one client's bundle measurement is absent THEN it is reported absent, not as an exact match", () => {
  const c = checkout(sized("claude-code", 9444), sized("codex", 9443));
  const exact = resultBundle(bundled(bundledTarget("claude-code", 9444), bundledTarget("codex", 9443)), c);
  assert.deepEqual(rows(exact), {
    "claude-code": ["match", 9444, 9444, 0],
    codex: ["match", 9443, 9443, 0],
  });
  assert.equal(exact.allMatch, true);
  assert.match(format(exact), /^2 of 2 targets match; 0 differ\.$/m);

  const missing = resultBundle(bundled(bundledTarget("claude-code", 9444)), c);
  assert.deepEqual(rows(missing), {
    "claude-code": ["match", 9444, 9444, 0],
    codex: ["absent", 9443, null, null],
  });
  assert.equal(missing.targets[1].reason, "no bundle measurement");
  assert.deepEqual(counts(missing), { total: 2, compared: 1, matching: 1, differing: 0, absent: 1, malformed: 0 });
  assert.equal(missing.complete, false);
  assert.equal(missing.allMatch, false);

  const out = run(bundled(bundledTarget("claude-code", 9444)), c);
  assert.equal(out.status, 1);
  assert.match(out.stdout, /^ +9443 +\? +\? +ABSENT +codex \(no bundle measurement\)$/m);
  assert.match(out.stdout, /^Incomplete: 1 of 2 targets compared/m);
  assert.doesNotMatch(out.stdout, /targets match/);
});

test("AC-12-5: WHEN the saved bundle comparison is incomplete for a client THEN its bytes are not used and it is absent", () => {
  const b = bundled(bundledTarget("claude-code", 9444, { complete: false }), bundledTarget("codex", 9443));
  const result = resultBundle(b, checkout(sized("claude-code", 9444), sized("codex", 9443)));
  assert.deepEqual(rows(result)["claude-code"], ["absent", 9444, null, null]);
  assert.equal(result.targets[0].reason, "bundle comparison incomplete");
  assert.equal(result.complete, false);
});

test("AC-12-5: WHEN either input is empty THEN it is never counted as success", () => {
  const none = resultBundle(bundled(), checkout());
  assert.deepEqual(rows(none), {
    "claude-code": ["absent", null, null, null],
    codex: ["absent", null, null, null],
  });
  assert.deepEqual(counts(none), { total: 2, compared: 0, matching: 0, differing: 0, absent: 2, malformed: 0 });
  assert.equal(none.complete, false);
  assert.equal(none.allMatch, false);
  const out = run(bundled(), checkout());
  assert.equal(out.status, 1);
  assert.doesNotMatch(out.stdout, /MATCH|targets match/);

  const noCheckout = resultBundle(bundled(bundledTarget("claude-code", 1), bundledTarget("codex", 1)), checkout());
  assert.deepEqual(rows(noCheckout).codex, ["absent", null, 1, null]);
  assert.equal(noCheckout.targets[1].reason, "no checkout measurement");

  assert.equal(run("", checkout()).status, 2);
  assert.match(run("", checkout()).stderr, /not valid JSON/);
  assert.equal(run({}, checkout()).status, 2);
  assert.equal(run(bundled(), {}).status, 2);
});

test("AC-12-5: WHEN a count is malformed or a target is listed twice THEN it is malformed, not compared", () => {
  const b = bundled(bundledTarget("claude-code", 9444), bundledTarget("codex", 9443), bundledTarget("codex", 9443));
  const c = checkout({ ...sized("claude-code", 9444), bytes: "9444" }, sized("codex", 9443));
  const result = resultBundle(b, c);
  assert.deepEqual(rows(result), {
    "claude-code": ["malformed", null, 9444, null],
    codex: ["malformed", 9443, null, null],
  });
  assert.equal(result.malformed, 2);
  assert.equal(result.complete, false);
});

test("the report holds target names and numbers only, never sources, roots or paths", () => {
  const b = bundled(bundledTarget("claude-code", 10, { complete: false }), bundledTarget("codex", 10));
  const c = checkout(sized("claude-code", 10), sized("codex", 10));
  c.targets[0].parts[0].source = "private-path/notes.md";
  assert.doesNotMatch(format(resultBundle(b, c)), /private-path|synthetic/);
  assert.doesNotMatch(run(b, c, "--json").stdout, /private-path|synthetic|source/);
});

test("bad arguments exit 2, and stdin works for one input", () => {
  const bad = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() }).status;
  assert.equal(bad("--bogus"), 2);
  assert.equal(bad("only-one.json"), 2);
  assert.equal(bad("-", "-"), 2);

  const dir = tmp("onrails-lean-result-bundle-");
  put(dir, "bundle.json", JSON.stringify(bundled(bundledTarget("claude-code", 9544), bundledTarget("codex", 9443))));
  const input = JSON.stringify(checkout(sized("claude-code", 9444), sized("codex", 9443)));
  const out = spawnSync(process.execPath, [SCRIPT, "--json", join(dir, "bundle.json"), "-"], { input, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(JSON.parse(out.stdout).targets[0].difference, 100);
});
