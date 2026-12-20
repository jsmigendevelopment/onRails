// Tests for scripts/lean/qa-proof.mjs (#3013 slice 4): the change in proven notices per observed notice, with both
// sample sizes, from qa-coverage.mjs's saved --json result. Inline synthetic fixtures only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { checkQa } from "../../scripts/lean/qa-coverage.mjs";
import { format, prove } from "../../scripts/lean/qa-proof.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const COVERAGE = fileURLToPath(new URL("../../scripts/lean/qa-coverage.mjs", import.meta.url));
const PROOF = fileURLToPath(new URL("../../scripts/lean/qa-proof.mjs", import.meta.url));
const MATCHED = "a".repeat(40); // QA passed at exactly this head
const EARLIER = "b".repeat(40); // QA passed here, an earlier head than the stale notice
const LATER = "c".repeat(40); // the stale notice's head: no QA record of its own
const CONFLICT = "d".repeat(40); // QA both passed and failed here

const NOTICES = {
  notices: [
    { issue: 101, sha: LATER, window: "before" },
    { issue: 102, sha: MATCHED, window: "after" },
    { issue: 103, sha: CONFLICT, window: "after" },
  ],
};
const QA = {
  records: [`QA: pass @ ${EARLIER}`, `QA: pass @ ${MATCHED}`, `QA: pass @ ${CONFLICT}`, `QA: fail @ ${CONFLICT}`],
};

const node = (script, args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: safeEnv() });

/** Runs the existing measurement on the saved inputs and saves its --json output, as a person would. */
function savedResult(notices, qa) {
  const dir = tmp("onrails-lean-qa-proof-");
  put(dir, "notices.json", JSON.stringify(notices));
  put(dir, "qa.json", JSON.stringify(qa));
  const out = node(COVERAGE, ["--json", join(dir, "notices.json"), join(dir, "qa.json")]);
  assert.equal(out.status, 0, out.stderr);
  put(dir, "qa-coverage.json", out.stdout);
  return { dir, path: join(dir, "qa-coverage.json"), saved: JSON.parse(out.stdout) };
}

test("AC-12191204-1: a matching pass, a stale pass and a conflicting revision give one proven notice", () => {
  const { path, saved } = savedResult(NOTICES, QA);
  // The proof starts from exactly what the existing measurement reports.
  assert.deepEqual(saved, JSON.parse(JSON.stringify(checkQa(NOTICES, QA))));
  assert.deepEqual(saved.windows.before, { notices: 1, withProof: 0, withoutProof: 1, measured: true, share: 0 });
  assert.deepEqual(saved.windows.after, { notices: 2, withProof: 1, withoutProof: 1, measured: true, share: 0.5 });
  assert.deepEqual(saved.credited.map((c) => c.issue), [102]);

  const out = node(PROOF, ["--json", "--counts", path]);
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.equal(r.complete, true);
  assert.deepEqual(r.missing, []);
  assert.deepEqual(r.before, {
    complete: true,
    proven: 0,
    observed: 1,
    share: 0,
    withoutProof: { total: 1, noRecord: 1, failed: 0, conflicting: 0 },
  });
  assert.deepEqual(r.after, {
    complete: true,
    proven: 1,
    observed: 2,
    share: 0.5,
    withoutProof: { total: 1, noRecord: 0, failed: 0, conflicting: 1 },
  });
  assert.deepEqual(r.change, { share: 0.5, before: 1, after: 2 });
  // The change matches the existing measurement's own shares.
  assert.equal(r.change.share, saved.windows.after.share - saved.windows.before.share);

  const text = node(PROOF, ["--counts", path]);
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "before: proven 0 of 1 notices (0.00); without proof 1 (no record 1, failed 0, conflicting 0)",
    "after: proven 1 of 2 notices (0.50); without proof 1 (no record 0, failed 0, conflicting 1)",
    "change: +0.50 (before 1 notices, after 2 notices)",
    "",
  ].join("\n"));
  // Counts only: no issue numbers or shas.
  assert.doesNotMatch(out.stdout + text.stdout, /aaaa|bbbb|cccc|dddd|10[123]/);
});

test("a fail alone is counted apart from a conflicting revision, and a drop is signed", () => {
  const r = prove(checkQa(
    { notices: [{ issue: 1, sha: MATCHED, window: "before" }, { issue: 2, sha: EARLIER, window: "after" }] },
    { records: [`QA: pass @ ${MATCHED}`, `QA: fail @ ${EARLIER}`] },
  ));
  assert.deepEqual(r.after.withoutProof, { total: 1, noRecord: 0, failed: 1, conflicting: 0 });
  assert.deepEqual(r.change, { share: -1, before: 1, after: 1 });
});

test("AC-12191204-2: absent evidence is named, never counted as a share or a change", () => {
  // A window with no notices: the existing measurement marks it unmeasured.
  const { path } = savedResult({ notices: [NOTICES.notices[1]] }, QA);
  const out = node(PROOF, ["--json", "--counts", path]);
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.equal(r.complete, false);
  assert.equal(r.change, null);
  assert.deepEqual(r.before, { complete: false, missing: ["before: unmeasured (no notices were observed)"] });
  assert.equal(r.after.complete, true);
  assert.deepEqual(r.missing, ["before: unmeasured (no notices were observed)"]);
  const text = node(PROOF, ["--counts", path]).stdout;
  assert.match(text, /^before: missing evidence: unmeasured \(no notices were observed\)$/m);
  assert.match(text, /^change: not measured \(missing evidence above\)$/m);

  // A whole window, or one required count, left out of the saved result.
  const full = checkQa(NOTICES, QA);
  const { withProof, ...noProof } = full.windows.after;
  assert.equal(withProof, 1);
  const r2 = prove({ ...full, windows: { after: noProof } });
  assert.equal(r2.complete, false);
  assert.equal(r2.change, null);
  assert.deepEqual(r2.missing, ["before: no saved counts", "after: withProof is missing or not a count"]);
  assert.equal(r2.after.share, undefined);

  // The notice lists the conflicting count comes from, left out.
  const { gaps, ...noGaps } = full;
  assert.equal(gaps.length, 2);
  const r3 = prove(noGaps);
  assert.equal(r3.complete, false);
  assert.deepEqual(r3.missing, ["saved result: gaps is missing or not a list"]);
  assert.match(format(r3), /^missing evidence: gaps is missing or not a list$/m);

  // Counts that do not add up are not evidence either.
  const r4 = prove({ ...full, windows: { ...full.windows, after: { ...full.windows.after, notices: 3 } } });
  assert.deepEqual(r4.missing, ["after: withProof plus withoutProof does not equal notices"]);
  assert.deepEqual(prove(null).missing, [
    "saved result: credited is missing or not a list",
    "saved result: gaps is missing or not a list",
    "before: no saved counts",
    "after: no saved counts",
  ]);
});

test("bad input exits 2 without echoing a path", () => {
  assert.equal(node(PROOF, []).status, 2);
  assert.equal(node(PROOF, ["--counts"]).status, 2);
  assert.equal(node(PROOF, ["--notices", "x.json"]).status, 2);
  const missing = node(PROOF, ["--counts", "/no/such/secret-result.json"]);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /could not be read \(ENOENT\)/);
  assert.doesNotMatch(missing.stderr, /secret-result/);
  const dir = tmp("onrails-lean-qa-proof-");
  put(dir, "bad.json", "not json");
  const bad = node(PROOF, ["--counts", join(dir, "bad.json")]);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /not JSON/);
});
