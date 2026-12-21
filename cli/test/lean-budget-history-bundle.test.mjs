// Tests for scripts/lean/budget-history-bundle.mjs (#3626 slice 2): when a source startup saving first reached the
// bundled kit, read from saved bundled-context.mjs --json results in input order. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { format, history } from "../../scripts/lean/budget-history-bundle.mjs";
import { M1_LIMIT } from "../../scripts/lean/m1-remaining.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/budget-history-bundle.mjs", import.meta.url));

/** A bundled-context --json target; `absent` names a part whose component the bundle lacks (incomplete). */
function target(name, sourceBytes, bundleBytes, absent = null) {
  const parts = ["instructions", "skills", "hook"].map((part) => ({
    part,
    missingFromSource: [],
    missingFromBundle: part === absent ? [`${part}-file`] : [],
  }));
  const complete = absent === null;
  return { target: name, status: complete ? "differs" : "incomplete", complete, sourceBytes, bundleBytes, difference: complete ? bundleBytes - sourceBytes : null, parts };
}
const report = (...targets) => ({ note: "synthetic", complete: targets.every((t) => t.complete), targets });
const rev = (revision, rep) => ({ revision, report: rep });

function run(input, ...flags) {
  const dir = tmp("onrails-lean-history-bundle-");
  put(dir, "in.json", typeof input === "string" ? input : JSON.stringify(input));
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "in.json")], { encoding: "utf8", env: safeEnv() });
}

const byName = (result) => Object.fromEntries(result.targets.map((t) => [t.target, t]));
const milestones = (t) => [t.status, t.sourceFirstFits, t.bundleBehind, t.delivered];

// The source fits at r2 while the bundle is still over; the bundle catches up at r3. codex already fits everywhere.
const SERIES = [
  rev("r1", report(target("claude-code", 9436, 9436), target("codex", 8000, 8000))),
  rev("r2", report(target("claude-code", 8958, 9436), target("codex", 8000, 8000))),
  rev("r3", report(target("claude-code", 8958, 8958), target("codex", 8000, 8000))),
];

test("AC-3626-2a: WHEN the source fits one revision before the bundle THEN that revision is the lag and the next is delivery", () => {
  const result = history(SERIES);
  assert.equal(result.limit, M1_LIMIT);
  assert.deepEqual(result.revisions, ["r1", "r2", "r3"]);
  const t = byName(result);
  assert.deepEqual(milestones(t["claude-code"]), ["delivered", "r2", "r2", "r3"]);
  assert.deepEqual(t["claude-code"].latest, { revision: "r3", sourceBytes: 8958, bundleBytes: 8958, bundleOver: 0 });
  assert.deepEqual(milestones(t.codex), ["delivered", "r1", null, "r1"]);
  assert.equal(result.complete, true);

  const out = run(SERIES);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^claude-code: delivered$/m);
  assert.match(out.stdout, /^  source fits, bundle over: r2$/m);
  assert.match(out.stdout, /^  both fit \(delivered\): +r3$/m);
  const json = JSON.parse(run(SERIES, "--json").stdout);
  assert.deepEqual(milestones(byName(json)["claude-code"]), ["delivered", "r2", "r2", "r3"]);
});

test("AC-3626-2a: WHEN the later bundle is incomplete THEN it cannot establish delivery, even with both totals under", () => {
  const input = [SERIES[0], SERIES[1], rev("r3", report(target("claude-code", 8958, 8000, "skills"), target("codex", 8000, 8000)))];
  const cc = byName(history(input))["claude-code"];
  assert.deepEqual(milestones(cc), ["waiting", "r2", "r2", null]);
  assert.deepEqual(cc.revisions[2], {
    revision: "r3", status: "incomplete", sourceBytes: 8958, bundleBytes: null, sourceFits: true, bundleFits: null,
    reason: "a startup component is absent, so the bundle cannot establish delivery",
  });
  assert.deepEqual(cc.latest, { revision: "r2", sourceBytes: 8958, bundleBytes: 9436, bundleOver: 478 });
  const out = run(input);
  assert.equal(out.status, 1, out.stderr);
  assert.match(out.stdout, /^ +8958 +\? +fits +\? +r3 \(incomplete: /m);
});

test("AC-3626-2b: WHEN evidence is missing THEN it is unmeasured, separate from a measured failure", () => {
  const input = [
    rev("r1", null),
    rev("r2", report(target("claude-code", 9436, 9436))),
    rev("r3", report(target("claude-code", 9000, 9000), target("codex", 8000, 8000))),
  ];
  const result = history(input);
  const t = byName(result);
  assert.deepEqual(t["claude-code"].revisions.map((r) => [r.status, r.sourceFits, r.bundleFits]), [
    ["missing", null, null], ["measured", false, false], ["measured", false, false],
  ]);
  assert.deepEqual(milestones(t["claude-code"]), ["source-over", null, null, null]);
  assert.equal(t["claude-code"].latest.bundleOver, 42);
  assert.deepEqual(t.codex.revisions.map((r) => r.status), ["missing", "missing", "measured"]);
  assert.deepEqual(milestones(t.codex), ["delivered", "r3", null, "r3"]);
  assert.equal(result.complete, false);

  const none = byName(history([rev("r1", null), rev("r2", report(target("claude-code", 1, 1)))])).codex;
  assert.deepEqual(milestones(none), ["unmeasured", null, null, null]);
  assert.equal(none.latest, null);

  const out = run(input);
  assert.equal(out.status, 1, out.stderr);
  assert.match(out.stdout, /^ +\? +\? +\? +\? +r1 \(missing: no saved measurement\)$/m);
  assert.match(out.stdout, /^Incomplete: /m);
  assert.match(format(history(SERIES)), /^Every target measured completely at every revision\.$/m);
});

test("AC-3626-2b: WHEN a count is not whole bytes THEN it is malformed and never read as zero", () => {
  const bad = { ...target("claude-code", 8000, 8000), bundleBytes: "8000" };
  const cc = byName(history([rev("r1", report(bad, target("codex", 1, 1)))]))["claude-code"];
  assert.equal(cc.revisions[0].status, "malformed");
  assert.match(cc.revisions[0].reason, /bundleBytes "8000"/);
  assert.equal(cc.status, "unmeasured");
});

test("WHEN the input is not an ordered list of revision and report pairs THEN exit 2 with the reason", () => {
  for (const [input, reason] of [
    [{ targets: [] }, /expected an ordered array/],
    [[{ revision: "", report: null }], /revision: expected a nonempty string/],
    [[rev("r1", null), rev("r1", null)], /r1 is listed twice/],
    [[rev("r1", { targets: "x" })], /report: expected bundled-context/],
    ["{", /not valid JSON/],
  ]) {
    const out = run(input);
    assert.equal(out.status, 2, String(input));
    assert.match(out.stderr, reason);
  }
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--bogus"], { encoding: "utf8", env: safeEnv() }).status, 2);
});
