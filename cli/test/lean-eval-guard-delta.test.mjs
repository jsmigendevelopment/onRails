// Tests for scripts/lean/eval-guard-delta.mjs (#3291 slice 2): guard outcomes kept apart from gains over the control
// between two saved evals results files, matched by scenario name. Synthetic input only: no model runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { compare, format, readRevision } from "../../scripts/lean/eval-guard-delta.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/eval-guard-delta.mjs", import.meta.url));

/** An arm as evals/run.mjs records it, with checks given as { id: pass }. */
const arm = (checks, status = "ok") => ({
  status, durationMs: 1000, costUsd: 0.01, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
  checks: Object.entries(checks).map(([id, pass]) => ({ id, pass })),
});
const arms = (withChecks, withoutChecks = withChecks) => ({ with: arm(withChecks), without: arm(withoutChecks) });
/** A one-shot scenario (no --repeat) with its saved verdict. */
const once = (name, verdict, withChecks, withoutChecks) => ({ name, verdict, arms: arms(withChecks, withoutChecks) });
/** A repeated scenario: [verdict, withChecks] per repeat, and the saved verdict over them. */
const repeated = (name, verdict, ...runs) => ({
  name, verdict, repeat: runs.length, passAtK: true, passAllK: runs.every(([v]) => v !== "fail"), passes: `${runs.filter(([v]) => v !== "fail").length}/${runs.length}`,
  runs: runs.map(([v, c]) => ({ verdict: v, arms: arms(c) })),
});
const file = (kitVersion, ...scenarios) => ({ runs: [{ kitVersion, model: "synthetic", scenarios }] });

function run(before, after, ...flags) {
  const dir = tmp("onrails-lean-guard-");
  put(dir, "before.json", typeof before === "string" ? before : JSON.stringify(before));
  put(dir, "after.json", JSON.stringify(after));
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "before.json"), join(dir, "after.json")], { encoding: "utf8", env: safeEnv() });
}

const byName = (rows) => Object.fromEntries(rows.map((r) => [r.scenario, r]));

test("slice 2 check 1: guard verdicts and failing checks are compared by scenario across revisions", () => {
  // Scenario order differs between the files; names still match.
  const before = file("0.8.0",
    once("stop-means-stop", "guard", { stops: true, "no-lecture": true }),
    once("asked-once", "guard", { "asks-once": true }),
  );
  const after = file("0.8.1",
    once("asked-once", "fail", { "asks-once": false }),
    once("stop-means-stop", "guard", { stops: true, "no-lecture": true }),
  );
  const result = compare(before, after);
  const g = byName(result.guards);
  assert.deepEqual(Object.keys(g).sort(), ["asked-once", "stop-means-stop"]);
  assert.equal(g["stop-means-stop"].change, "stayed-green");
  assert.equal(g["stop-means-stop"].guardFrom, "saved verdict");
  assert.deepEqual(g["stop-means-stop"].after.failing, []);
  assert.equal(g["asked-once"].before.verdict, "guard");
  assert.equal(g["asked-once"].after.verdict, "fail");
  assert.equal(g["asked-once"].change, "turned-red");
  assert.deepEqual(g["asked-once"].after.failing, [{ check: "asks-once", fails: 1, runs: 1 }]);
  assert.deepEqual(g["asked-once"].newlyFailing, ["asks-once"]);

  const out = run(before, after);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^ {2}asked-once \[saved verdict\]: guard → fail \(turned-red\); none \| asks-once 1\/1; newly failing: asks-once$/m);
  assert.match(out.stdout, /^Source: eval results only \(not the 24-hour production samples in docs\/lean-core\.md\)$/m);
});

test("slice 2 check 1: repeated runs count failing checks run by run, and a repeat's guard verdict marks the guard", () => {
  const before = file("0.8.0", repeated("asked-once", "guard", ["guard", { a: true }], ["guard", { a: true }], ["guard", { a: true }]));
  const after = file("0.8.1", repeated("asked-once", "fail", ["guard", { a: true }], ["fail", { a: false }], ["guard", { a: true }]));
  const b = readRevision(before, "before").scenarios.get("asked-once");
  assert.equal(b.savedGuard, true);
  assert.equal(b.runs, 3);
  const [g] = compare(before, after).guards;
  assert.equal(g.change, "turned-red");
  assert.deepEqual(g.after.failing, [{ check: "a", fails: 1, runs: 3 }]);
});

test("slice 2 check 2: a guard staying green contributes zero demonstrated gains, even with a pass verdict", () => {
  // A guard can be saved as "pass" in one repeat when the control happened to fail; it is still no gain.
  const before = file("0.8.0", once("stop-means-stop", "guard", { stops: true }), once("intake", "no-difference", { c: true }));
  const after = file("0.8.1", repeated("stop-means-stop", "pass", ["guard", { stops: true }], ["pass", { stops: true }]), once("intake", "no-difference", { c: true }));
  const result = compare(before, after);
  assert.equal(result.guards.length, 1);
  assert.equal(result.guards[0].change, "stayed-green");
  assert.equal(result.guards[0].demonstratedGains, 0);
  assert.equal(result.summary.guardGains, 0);
  assert.equal(result.summary.demonstratedGainsBefore, 0);
  assert.equal(result.summary.demonstratedGainsAfter, 0);
  assert.deepEqual(result.gainsGained, []);
  assert.match(format(result), /^Demonstrated gains over the control \(ordinary scenarios with verdict pass\): before 0, after 0$/m);
});

test("slice 2 check 2: a guard turning red appears even when ordinary scenarios improve", () => {
  const before = file("0.8.0",
    once("intake", "no-difference", { "asks-first": true }, { "asks-first": true }),
    once("review", "fail", { "cites-line": false }),
    once("stop-means-stop", "guard", { stops: true }),
  );
  const after = file("0.8.1",
    once("intake", "pass", { "asks-first": true }, { "asks-first": false }),
    once("review", "pass", { "cites-line": true }, { "cites-line": false }),
    once("stop-means-stop", "fail", { stops: false }),
  );
  const result = compare(before, after);
  assert.deepEqual(result.gainsGained, ["intake", "review"]);
  assert.equal(result.summary.demonstratedGainsBefore, 0);
  assert.equal(result.summary.demonstratedGainsAfter, 2);
  assert.deepEqual(result.guardsTurnedRed, ["stop-means-stop"]);
  assert.equal(result.summary.guardRedDespiteGains, true);
  // The guard is never among the ordinary scenarios, so it cannot be netted against their gains.
  assert.equal(result.ordinary.some((o) => o.scenario === "stop-means-stop"), false);

  const out = run(before, after);
  assert.equal(out.status, 0, out.stderr);
  const text = out.stdout;
  assert.match(text, /^A guard turned red although the ordinary scenarios did not get worse: the gains do not cover it\.$/m);
  const red = text.slice(text.indexOf("Guards turned red:"), text.indexOf("Every guard"));
  assert.match(red, /^ {2}stop-means-stop: guard → fail; failing checks after: stops 1\/1$/m);
  assert.ok(text.indexOf("Guards turned red:") < text.indexOf("Ordinary scenarios"));

  const json = JSON.parse(run(before, after, "--json").stdout);
  assert.deepEqual(json.guardsTurnedRed, ["stop-means-stop"]);
  assert.deepEqual(json.summary, result.summary);
});

test("--guard names a guard that saved no guard verdict in either file", () => {
  const before = file("0.8.0", once("asked-once", "fail", { a: false }), once("intake", "pass", { c: true }, { c: false }));
  const after = file("0.8.1", once("asked-once", "fail", { a: false }), once("intake", "pass", { c: true }, { c: false }));
  assert.equal(compare(before, after).guards.length, 0);
  const result = compare(before, after, { guards: ["asked-once", "missing"] });
  assert.equal(result.guards[0].guardFrom, "--guard");
  assert.equal(result.guards[0].change, "stayed-red");
  assert.deepEqual(result.guardsStayedRed, ["asked-once"]);
  assert.deepEqual(result.namedNotFound, ["missing"]);
  assert.equal(result.summary.demonstratedGainsAfter, 1);
  const out = run(before, after, "--guard", "asked-once");
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^ {2}asked-once \[--guard\]: fail → fail \(stayed-red\)/m);
});

test("contrast: an ordinary scenario losing its gain is a lost gain, not a guard outcome", () => {
  const result = compare(file("0.8.0", once("intake", "pass", { c: true }, { c: false })), file("0.8.1", once("intake", "fail", { c: false })));
  assert.deepEqual(result.gainsLost, ["intake"]);
  assert.deepEqual(result.guards, []);
  assert.equal(result.summary.guardRedDespiteGains, false);
  assert.doesNotMatch(format(result), /gains do not cover it/);
});

test("a scenario on one side only is added or removed, never turned red", () => {
  const result = compare(file("0.8.0", once("old-guard", "guard", { a: true })), file("0.8.1", once("new-guard", "guard", { b: true })));
  assert.deepEqual(result.guards.map((g) => [g.scenario, g.change]), [["old-guard", "removed"], ["new-guard", "added"]]);
  assert.deepEqual(result.guardsTurnedRed, []);
});

test("bad input is refused with exit 2, not reported as no change", () => {
  assert.equal(run("{ not json", file("0.8.1")).status, 2);
  const noRuns = run({ scenarios: [] }, file("0.8.1"));
  assert.equal(noRuns.status, 2);
  assert.match(noRuns.stderr, /expected an evals results file with "runs"/);
  const badVerdict = run(file("0.8.0", once("intake", "maybe", { c: true })), file("0.8.1"));
  assert.equal(badVerdict.status, 2);
  assert.match(badVerdict.stderr, /verdict: expected one of/);
  const usage = spawnSync(process.execPath, [SCRIPT, "only-one.json"], { encoding: "utf8", env: safeEnv() });
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /^usage: eval-guard-delta\.mjs/);
  const noName = spawnSync(process.execPath, [SCRIPT, "--guard", "a.json", "b.json"], { encoding: "utf8", env: safeEnv() });
  assert.equal(noName.status, 2);
});
