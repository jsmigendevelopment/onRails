// Tests for scripts/lean/eval-model-pairs.mjs (#3293 slice 2): observations of two saved eval results files grouped by
// scenario, model and claudeCodeVersion, comparable groups apart from unmatched ones. Synthetic { runs } files only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { evalModelPairs, format } from "../../scripts/lean/eval-model-pairs.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/eval-model-pairs.mjs", import.meta.url));
const arm = (v) => ({ status: "ok", checks: [{ id: "c", pass: true }], durationMs: 1000, costUsd: 0.01, ...(v === undefined ? {} : { claudeCodeVersion: v }) });
const one = (name, v = "2.1.0", extra = {}) => ({ name, verdict: "pass", arms: { with: arm(v), without: arm(v) }, ...extra });
const bare = (name) => ({ name, verdict: "pass", arms: { with: arm(), without: arm() } });
const repeated = (name, k, v = "2.1.0") => ({ name, verdict: "pass", repeat: k, runs: Array.from({ length: k }, (_, i) => ({ verdict: i ? "pass" : "fail", arms: { with: arm(v), without: arm(v) } })) });
const file = (...runs) => ({ runs });
const entry = (scenarios, extra = {}) => ({ model: "claude-haiku-5-5", kitVersion: "0.8", claudeCodeVersion: "2.1.0", scenarios, ...extra });
const node = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

test("AC-3293-2-1: same scenario, model and client pair as one comparable group", () => {
  const r = evalModelPairs(file(entry([one("alpha")])), file(entry([one("alpha")], { kitVersion: "0.9" })));
  assert.equal(r.comparable.length, 1);
  assert.deepEqual(r.comparable[0], {
    scenario: "alpha", model: "claude-haiku-5-5", claudeCodeVersion: "2.1.0",
    before: { observations: 1, verdicts: ["pass"] }, after: { observations: 1, verdicts: ["pass"] },
  });
  assert.deepEqual(r.unmatched, []);
});

test("AC-3293-2-1: groups by scenario, model and client; comparable groups are listed apart from unmatched ones", () => {
  const before = file(entry([one("alpha"), one("beta"), one("gone")]));
  const after = file(entry([one("alpha"), one("new")]), entry([one("beta")], { model: "claude-sonnet-5-5" }));
  const r = evalModelPairs(before, after);
  assert.deepEqual(r.comparable.map((c) => c.scenario), ["alpha"]);
  assert.deepEqual(r.unmatched.map((u) => [u.side, u.scenario, u.model, u.reasons]), [
    ["before", "beta", "claude-haiku-5-5", ["model changed"]],
    ["before", "gone", "claude-haiku-5-5", ["scenario on one side only"]],
    ["after", "beta", "claude-sonnet-5-5", ["model changed"]],
    ["after", "new", "claude-haiku-5-5", ["scenario on one side only"]],
  ]);
  assert.equal(r.totals.comparable, 1);
  assert.deepEqual(r.totals.scenariosUnpaired, ["beta", "gone", "new"]);
  const text = format(r);
  assert.ok(text.indexOf("comparable (") < text.indexOf("alpha ·") && text.indexOf("alpha ·") < text.indexOf("unmatched ("));
});

test("AC-3293-2-1: one file holding two models keeps the matching model paired and the other unmatched", () => {
  const before = file(entry([one("alpha")]), entry([one("alpha")], { model: "claude-sonnet-5-5" }));
  const after = file(entry([one("alpha")]));
  const r = evalModelPairs(before, after);
  assert.deepEqual(r.comparable.map((c) => c.model), ["claude-haiku-5-5"]);
  assert.deepEqual(r.unmatched.map((u) => [u.side, u.model, u.reasons]), [["before", "claude-sonnet-5-5", ["model changed"]]]);
  assert.equal(r.totals.scenariosPaired, 1);
});

test("AC-3293-2-2: a client change alone prevents a direct pairing", () => {
  const r = evalModelPairs(file(entry([one("alpha")])), file(entry([one("alpha", "2.2.0")], { claudeCodeVersion: "2.2.0" })));
  assert.deepEqual(r.comparable, []);
  assert.deepEqual(r.unmatched.map((u) => [u.side, u.claudeCodeVersion, u.reasons]), [
    ["before", "2.1.0", ["client changed"]],
    ["after", "2.2.0", ["client changed"]],
  ]);
  assert.match(format(r), /comparable \(same scenario, model and client\):\n {2}none\n/);
});

test("AC-3293-2-2: unknown client versions stay visible and do not imply equality", () => {
  const unknown = { claudeCodeVersion: null };
  const r = evalModelPairs(file(entry([one("alpha", null)], unknown)), file(entry([bare("alpha")], unknown)));
  assert.deepEqual(r.comparable, [], "two unknown clients are not the same client");
  assert.deepEqual(r.unmatched.map((u) => [u.side, u.claudeCodeVersion, u.clientSources, u.reasons]), [
    ["before", null, ["none"], ["client unknown"]],
    ["after", null, ["none"], ["client unknown"]],
  ]);
  assert.match(format(r), /before alpha · claude-haiku-5-5 · client unknown: 1 observation\(s\); client unknown/);
});

test("AC-3293-2-2: an unknown client on one side does not pair with a known one, and an unknown model never pairs", () => {
  const r = evalModelPairs(file(entry([one("alpha", null), one("beta")], { claudeCodeVersion: null })), file(entry([one("alpha"), one("beta")], { model: null })));
  assert.deepEqual(r.comparable, []);
  const by = Object.fromEntries(r.unmatched.map((u) => [`${u.side} ${u.scenario}`, u.reasons]));
  assert.deepEqual(by["before alpha"], ["model unknown", "client unknown"]);
  assert.deepEqual(by["before beta"], ["model unknown"]);
  assert.deepEqual(by["after beta"], ["model unknown"]);
});

test("AC-3293-2-2: arms of one repeat that disagree on the client leave its version unknown", () => {
  const mixed = { name: "alpha", verdict: "pass", arms: { with: arm("2.1.0"), without: arm("2.2.0") } };
  const r = evalModelPairs(file(entry([mixed])), file(entry([one("alpha")])));
  assert.deepEqual(r.comparable, []);
  assert.deepEqual(r.unmatched[0].clientSources, ["mixed"]);
  assert.deepEqual(r.unmatched[0].reasons, ["client unknown"]);
});

test("an arm's own client version wins over the run's, which fills in when arms recorded none", () => {
  const r = evalModelPairs(file(entry([bare("alpha")], { claudeCodeVersion: "2.1.0" })), file(entry([one("alpha")], { claudeCodeVersion: "9.9.9" })));
  assert.equal(r.comparable.length, 1);
  assert.equal(r.comparable[0].claudeCodeVersion, "2.1.0");
});

test("one-shot and repeated runs: each repeat is one observation of its group, verdicts reported as recorded", () => {
  const before = file(entry([one("alpha")]));
  const after = file(entry([repeated("alpha", 3)], { repeat: 3 }));
  const [c] = evalModelPairs(before, after).comparable;
  assert.deepEqual(c.before, { observations: 1, verdicts: ["pass"] });
  assert.deepEqual(c.after, { observations: 3, verdicts: ["fail", "pass", "pass"] });
});

test("repeats split by client: the repeats on the matching client pair, the rest stay unmatched", () => {
  const split = { name: "alpha", verdict: "pass", repeat: 2, runs: [
    { verdict: "pass", arms: { with: arm("2.1.0"), without: arm("2.1.0") } },
    { verdict: "pass", arms: { with: arm("2.2.0"), without: arm("2.2.0") } },
  ] };
  const r = evalModelPairs(file(entry([one("alpha")])), file(entry([split], { repeat: 2 })));
  assert.deepEqual(r.comparable.map((c) => [c.claudeCodeVersion, c.after.observations]), [["2.1.0", 1]]);
  assert.deepEqual(r.unmatched.map((u) => [u.side, u.claudeCodeVersion, u.reasons]), [["after", "2.2.0", ["client changed"]]]);
});

test("CLI: --json prints the result; bad input exits 2 naming a field path, not a value", () => {
  const dir = tmp("eval-model-pairs-");
  put(dir, "before.json", JSON.stringify(file(entry([one("alpha")]))));
  put(dir, "after.json", JSON.stringify(file(entry([one("alpha", "2.2.0")]))));
  put(dir, "bad.json", JSON.stringify(file(entry([one("alpha")], { model: 42, note: "secret-value" }))));
  put(dir, "bad-arm.json", JSON.stringify(file(entry([one("alpha", 7)]))));
  const ok = node("--json", `${dir}/before.json`, `${dir}/after.json`);
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout).unmatched.map((u) => u.reasons), [["client changed"], ["client changed"]]);
  const text = node(`${dir}/before.json`, `${dir}/after.json`);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /comparable 0, unmatched before 1, after 1; scenarios paired 0 of 1/);
  const bad = node(`${dir}/before.json`, `${dir}/bad.json`);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /after: runs\[0\]\.model is not a string/);
  assert.doesNotMatch(bad.stderr, /secret-value|42/);
  const badArm = node(`${dir}/bad-arm.json`, `${dir}/after.json`);
  assert.equal(badArm.status, 2);
  assert.match(badArm.stderr, /before: runs\[0\]\.scenarios\[0\]\.arms\.with\.claudeCodeVersion is not a string/);
  assert.equal(node(`${dir}/before.json`).status, 2);
  assert.equal(node(`${dir}/before.json`, `${dir}/nope.json`).status, 2);
});
