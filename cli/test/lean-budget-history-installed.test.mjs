// Tests for scripts/lean/budget-history-installed.mjs (#3626 slice 3): when an installed project first received the
// startup saving, read from saved installed-startup.mjs --json results in input order. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { format, history } from "../../scripts/lean/budget-history-installed.mjs";
import { M1_LIMIT } from "../../scripts/lean/m1-remaining.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/budget-history-installed.mjs", import.meta.url));

/** An installed-startup --json row for a measured target. */
function measured(target, reference, installed) {
  const passes = installed <= M1_LIMIT;
  return {
    target, status: "measured", reference, installed, difference: installed - reference, parts: [],
    m1: { status: passes ? "pass" : "over", bytes: installed, limit: M1_LIMIT, toCut: Math.max(0, installed - M1_LIMIT), passes },
  };
}
const unavailable = (target, reason) => ({ target, status: "unavailable", reason, m1: null });
const report = (...rows) => ({ limit: M1_LIMIT, targets: rows.length, measured: rows.filter((r) => r.status === "measured").length, rows });
const rev = (revision, rep) => ({ revision, report: rep });

function run(input, ...flags) {
  const dir = tmp("onrails-lean-history-installed-");
  put(dir, "in.json", typeof input === "string" ? input : JSON.stringify(input));
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "in.json")], { encoding: "utf8", env: safeEnv() });
}

const byName = (result) => Object.fromEntries(result.targets.map((t) => [t.target, t]));
const milestones = (t) => [t.status, t.referenceFirstPasses, t.installedFirstPasses];

// The reference passes from r1; the installed project is still over at r1 and r2 and first passes at r3.
// codex passes in both from r1.
const SERIES = [
  rev("r1", report(measured("claude-code", 8958, 9436), measured("codex", 8000, 8000))),
  rev("r2", report(measured("claude-code", 8958, 9000), measured("codex", 8000, 8000))),
  rev("r3", report(measured("claude-code", 8958, 8958), measured("codex", 8000, 8000))),
];

test("AC-3626-3a: WHEN the reference passes at the first revision and the install only at the third THEN both are shown", () => {
  const result = history(SERIES);
  assert.equal(result.limit, M1_LIMIT);
  assert.deepEqual(result.revisions, ["r1", "r2", "r3"]);
  const t = byName(result);
  assert.deepEqual(milestones(t["claude-code"]), ["received", "r1", "r3"]);
  assert.deepEqual(t["claude-code"].revisions.map((r) => r.installedPasses), [false, false, true]);
  assert.deepEqual(t["claude-code"].latest, { revision: "r3", referenceBytes: 8958, installedBytes: 8958, installedOver: 0 });
  assert.deepEqual(milestones(t.codex), ["received", "r1", "r1"]);
  assert.equal(result.complete, true);

  const out = run(SERIES);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^claude-code: received$/m);
  assert.match(out.stdout, /^  reference first passes: r1$/m);
  assert.match(out.stdout, /^  installed first passes: r3$/m);
  const json = JSON.parse(run(SERIES, "--json").stdout);
  assert.deepEqual(milestones(byName(json)["claude-code"]), ["received", "r1", "r3"]);
});

test("AC-3626-3a: WHEN the install regresses after passing THEN the first pass stays and the latest overage is shown", () => {
  const input = [...SERIES, rev("r4", report(measured("claude-code", 8958, 8961), measured("codex", 8000, 8000)))];
  const cc = byName(history(input))["claude-code"];
  assert.deepEqual(milestones(cc), ["received", "r1", "r3"]);
  assert.deepEqual(cc.latest, { revision: "r4", referenceBytes: 8958, installedBytes: 8961, installedOver: 3 });
  assert.match(format(history(input)), /^  latest measured: r4, installed 8961 B, 3 B over$/m);
});

test("AC-3626-3a: WHEN the install is unavailable THEN it is left unmeasured, never a pass or a failure", () => {
  const input = [
    SERIES[0],
    rev("r2", report(measured("claude-code", 8958, 9000), unavailable("codex", "installed: AGENTS.md missing"))),
    rev("r3", report(unavailable("claude-code", "installed: project root not found"), unavailable("codex", "installed: project root not found"))),
  ];
  const result = history(input);
  const cc = byName(result)["claude-code"];
  assert.deepEqual(cc.revisions[2], {
    revision: "r3", status: "unavailable", referenceBytes: null, installedBytes: null, referencePasses: null, installedPasses: null,
    reason: "install not measured (installed: project root not found)",
  });
  assert.deepEqual(milestones(cc), ["waiting", "r1", null]);
  assert.deepEqual(cc.latest, { revision: "r2", referenceBytes: 8958, installedBytes: 9000, installedOver: 42 });
  assert.equal(result.complete, false);

  const out = run(input);
  assert.equal(out.status, 1, out.stderr);
  assert.match(out.stdout, /^ +\? +\? +\? +\? +r3 \(unavailable: install not measured/m);
});

test("AC-3626-3b: WHEN evidence is missing THEN it is unmeasured, separate from a measured failure", () => {
  const input = [
    rev("r1", null),
    rev("r2", report(measured("claude-code", 9436, 9436))),
    rev("r3", report(measured("claude-code", 9000, 9000), measured("codex", 8000, 8000))),
  ];
  const result = history(input);
  const t = byName(result);
  assert.deepEqual(t["claude-code"].revisions.map((r) => [r.status, r.referencePasses, r.installedPasses]), [
    ["missing", null, null], ["measured", false, false], ["measured", false, false],
  ]);
  assert.deepEqual(milestones(t["claude-code"]), ["reference-over", null, null]);
  assert.equal(t["claude-code"].latest.installedOver, 42);
  assert.deepEqual(t.codex.revisions.map((r) => r.status), ["missing", "missing", "measured"]);
  assert.deepEqual(milestones(t.codex), ["received", "r3", "r3"]);
  assert.equal(result.complete, false);

  const none = byName(history([rev("r1", null), rev("r2", report(measured("claude-code", 1, 1)))])).codex;
  assert.deepEqual(milestones(none), ["unmeasured", null, null]);
  assert.equal(none.latest, null);

  const out = run(input);
  assert.equal(out.status, 1, out.stderr);
  assert.match(out.stdout, /^ +\? +\? +\? +\? +r1 \(missing: no saved measurement\)$/m);
  assert.match(out.stdout, /^Incomplete: /m);
  assert.match(format(history(SERIES)), /^Every target measured at every revision\.$/m);
});

test("AC-3626-3b: WHEN a count is not whole bytes THEN it is malformed and never read as zero", () => {
  const bad = { ...measured("claude-code", 8000, 8000), installed: "8000" };
  const cc = byName(history([rev("r1", report(bad, measured("codex", 1, 1)))]))["claude-code"];
  assert.equal(cc.revisions[0].status, "malformed");
  assert.match(cc.revisions[0].reason, /installed "8000"/);
  assert.equal(cc.status, "unmeasured");
});

test("WHEN the input is not an ordered list of revision and report pairs THEN exit 2 with the reason", () => {
  for (const [input, reason] of [
    [{ rows: [] }, /expected an ordered array/],
    [[{ revision: "", report: null }], /revision: expected a nonempty string/],
    [[rev("r1", null), rev("r1", null)], /r1 is listed twice/],
    [[rev("r1", { rows: "x" })], /report: expected installed-startup/],
    ["{", /not valid JSON/],
  ]) {
    const out = run(input);
    assert.equal(out.status, 2, String(input));
    assert.match(out.stderr, reason);
  }
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--bogus"], { encoding: "utf8", env: safeEnv() }).status, 2);
});
