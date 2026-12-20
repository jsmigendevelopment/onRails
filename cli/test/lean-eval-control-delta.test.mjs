// Tests for scripts/lean/eval-control-delta.mjs (#3291 slice 3): where the kit stopped helping between two saved evals
// results files, by pairing "with" and "without" per check ID inside each run. Synthetic input only: no model runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { compare, format, pairRevision } from "../../scripts/lean/eval-control-delta.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/eval-control-delta.mjs", import.meta.url));

/** An arm as evals/run.mjs records it, with checks given as { id: pass }. */
const arm = (checks, status = "ok") => ({
  status, durationMs: 1000, costUsd: 0.01, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
  checks: Object.entries(checks).map(([id, pass]) => ({ id, pass })),
});
const pair = (withChecks, withoutChecks) => ({ with: arm(withChecks), without: arm(withoutChecks) });
/** A one-shot scenario (no --repeat): arms at the top level. */
const once = (name, arms) => ({ name, verdict: "pass", arms });
/** A repeated scenario: one record per repeat. */
const repeated = (name, ...runs) => ({ name, verdict: "pass", repeat: runs.length, runs: runs.map((arms) => ({ verdict: "pass", arms })) });
const file = (kitVersion, ...scenarios) => ({ runs: [{ kitVersion, model: "synthetic", scenarios }] });

const byCheck = (result) => Object.fromEntries(result.checks.map((c) => [`${c.scenario}:${c.check}`, { change: c.change, causes: c.causes }]));

function run(before, after, ...flags) {
  const dir = tmp("onrails-lean-control-");
  put(dir, "before.json", typeof before === "string" ? before : JSON.stringify(before));
  put(dir, "after.json", JSON.stringify(after));
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "before.json"), join(dir, "after.json")], { encoding: "utf8", env: safeEnv() });
}

test("slice 3 check 1: with and without are paired by check ID inside each run and the directional result is compared by revision", () => {
  // Checks listed in a different order on each arm still pair by ID.
  const intake = () => pair({ "asks-first": true, "no-guess": true, "names-file": true }, { "names-file": true, "no-guess": false, "asks-first": false });
  const before = file("0.8.0", once("intake", intake()), once("review", pair({ "cites-line": true }, { "cites-line": false })));
  const after = file("0.8.1", once("intake", intake()), once("review", pair({ "cites-line": false }, { "cites-line": false })));

  const result = compare(before, after);
  assert.deepEqual(result.before.kitVersions, ["0.8.0"]);
  assert.deepEqual(result.after.kitVersions, ["0.8.1"]);
  assert.deepEqual(byCheck(result), {
    "intake:asks-first": { change: "unchanged", causes: [] },
    "intake:no-guess": { change: "unchanged", causes: [] },
    "intake:names-file": { change: "unchanged", causes: [] },
    "review:cites-line": { change: "win lost", causes: ["kit newly failing"] },
  });
  const cites = result.checks.find((c) => c.check === "cites-line");
  assert.deepEqual(cites.before, { paired: 1, wins: 1, ties: 0, losses: 0, withPasses: 1, withoutPasses: 0 });
  assert.deepEqual(cites.after, { paired: 1, wins: 0, ties: 1, losses: 0, withPasses: 0, withoutPasses: 0 });
  assert.equal(result.summary.winsLost, 1);
});

test("slice 3 check 1: repeated runs are paired run by run, never across runs", () => {
  // Kit passes in run 1 only, control in run 2 only: pairing inside each run gives one win and one loss, not two wins.
  const twisted = file("0.8.0", repeated("intake", pair({ c: true }, { c: false }), pair({ c: false }, { c: true })));
  const { checks } = pairRevision(twisted, "before");
  assert.deepEqual([...checks.values()][0].tally, { paired: 2, wins: 1, ties: 0, losses: 1, withPasses: 1, withoutPasses: 1 });

  const before = file("0.8.0", repeated("intake", pair({ c: true }, { c: false }), pair({ c: true }, { c: false }), pair({ c: true }, { c: false })));
  const after = file("0.8.1", repeated("intake", pair({ c: true }, { c: false }), pair({ c: true }, { c: true }), pair({ c: true }, { c: false })));
  assert.deepEqual(byCheck(compare(before, after)), { "intake:c": { change: "win shrank", causes: ["control caught up"] } });
});

test("slice 3 check 2: a control catching up and a newly failing kit both remove a win, and are told apart", () => {
  const before = file("0.8.0", once("intake", pair({ caught: true, broke: true, both: true }, { caught: false, broke: false, both: false })));
  const after = file("0.8.1", once("intake", pair({ caught: true, broke: false, both: false }, { caught: true, broke: false, both: true })));
  const result = compare(before, after);
  assert.deepEqual(byCheck(result), {
    "intake:caught": { change: "win lost", causes: ["control caught up"] },
    "intake:broke": { change: "win lost", causes: ["kit newly failing"] },
    "intake:both": { change: "win lost", causes: ["control caught up", "kit newly failing"] },
  });
  assert.deepEqual(result.summary, { compared: 3, winsLost: 3, controlCaughtUp: 2, kitNewlyFailing: 2, winsGained: 0 });

  const out = run(before, after);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^ {2}intake › caught: win lost; control caught up$/m);
  assert.match(out.stdout, /^ {2}intake › broke: win lost; kit newly failing$/m);
  assert.match(out.stdout, /^ {2}intake › both: win lost; control caught up and kit newly failing$/m);
  assert.match(out.stdout, /^Source: eval results only \(not the 24-hour production samples in docs\/lean-core\.md\)$/m);
  assert.deepEqual(byCheck(JSON.parse(run(before, after, "--json").stdout)), byCheck(result));
});

test("contrast: a kit that newly passes where the control fails is a gain, not a loss", () => {
  const before = file("0.8.0", once("intake", pair({ c: false }, { c: false })));
  const after = file("0.8.1", once("intake", pair({ c: true }, { c: false })));
  const result = compare(before, after);
  assert.deepEqual(byCheck(result), { "intake:c": { change: "win gained", causes: [] } });
  assert.equal(result.summary.winsLost, 0);
  assert.equal(result.summary.winsGained, 1);
});

test("slice 3 check 2: incomplete arm pairs are left out and counted, never scored as a loss", () => {
  const before = file("0.8.0",
    once("intake", pair({ kept: true, solo: true }, { kept: false })),
    once("errored", pair({ c: true }, { c: false })),
    once("halved", pair({ c: true }, { c: false })),
  );
  const after = file("0.8.1",
    once("intake", pair({ kept: true, solo: false }, { kept: false })),
    once("errored", { with: arm({ c: false }, "timeout"), without: arm({ c: false }) }),
    once("halved", { with: arm({ c: false }) }),
  );
  const result = compare(before, after);
  // Only intake:kept has a complete pair on both sides. "solo" is on the kit arm only, so its kit failure is not a lost win.
  assert.deepEqual(byCheck(result), { "intake:kept": { change: "unchanged", causes: [] } });
  assert.deepEqual(result.before.excluded, { armMissing: 0, armNotOk: 0, oneArmOnly: 1 });
  assert.deepEqual(result.after.excluded, { armMissing: 1, armNotOk: 1, oneArmOnly: 1 });
  assert.deepEqual(result.unmeasured, [
    { scenario: "errored", check: "c", missingFrom: "after" },
    { scenario: "halved", check: "c", missingFrom: "after" },
  ]);
  assert.equal(result.summary.winsLost, 0);
  assert.match(format(result), /^ {2}errored › c: missing from after$/m);
  assert.match(format(result), /^Excluded pairs: before 0 with an arm missing, 0 with an arm not ok, 1 on one arm only; after 1 with an arm missing, 1 with an arm not ok, 1 on one arm only$/m);
});

test("bad input is refused with exit 2, not reported as no change", () => {
  assert.equal(run("{ not json", file("0.8.1")).status, 2);
  const noRuns = run({ scenarios: [] }, file("0.8.1"));
  assert.equal(noRuns.status, 2);
  assert.match(noRuns.stderr, /expected an evals results file with "runs"/);
  const twice = file("0.8.0", once("intake", pair({ c: true }, { c: false })));
  twice.runs[0].scenarios[0].arms.with.checks.push({ id: "c", pass: false });
  assert.match(run(twice, file("0.8.1")).stderr, /check c is listed twice/);
  const usage = spawnSync(process.execPath, [SCRIPT, "only-one.json"], { encoding: "utf8", env: safeEnv() });
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /^usage: eval-control-delta\.mjs/);
});
