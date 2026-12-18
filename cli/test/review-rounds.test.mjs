// #2419: QA reports flaky runs, findings keep their IDs across rounds, later rounds rule on every earlier finding, and a
// finding disputed for two rounds goes to an adjudicator instead of a third fix round.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { spawnSync } from "./child.mjs";
import { block, check, fails, footer, header, passes, PR, ROOT } from "./check-review-fixtures.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const OWNER = "jay";
const FIRST_HEAD = "a".repeat(40);
const HEAD = "b".repeat(40);
const FIX = "e".repeat(40);
const ID = "aaaaaaa-1";
const raised = {
  number: 1, kind: "must fix", category: "regression", id: ID, location: "app.mjs:14",
  expected: "Main returns 200.", actual: "Head returns 500.", evidence: "Same request on both revisions.",
};

function script(path, input, args = []) {
  const result = spawnSync(process.execPath, [join(ROOT, path), ...args], {
    input, encoding: "utf8", timeout: 5000, env: safeEnv(),
  });
  assert.ifError(result.error);
  return result;
}

function verdict(sha, findings, rulings) {
  const must = findings.length;
  const parts = [header(must > 0 ? "changes" : "pass", sha)];
  if (rulings) parts.push(["```rulings", JSON.stringify(rulings), "```", ""].join("\n"));
  parts.push(block(findings), footer({ sha, verdict: must > 0 ? "changes" : "pass", must, nice: 0 }), "");
  return parts.join("\n");
}
const comment = (body, login = OWNER) => ({ id: 1, user: { login }, body });
const upheld = { id: ID, ruling: "upheld", reason: "Head still returns 500." };

test("AC-2419-4: WHEN a QA run fails and then passes THEN it is reported flaky and QA does not pass", () => {
  const qa = (checks) => script(".agents/skills/qa/scripts/qa-result.mjs", JSON.stringify({ sha: HEAD, checks }));
  const flaky = qa([{ id: "AC-12-1", runs: ["pass"] }, { id: "AC-12-2", runs: ["fail", "pass"] }]);
  assert.equal(flaky.status, 0, flaky.stderr);
  assert.equal(flaky.stdout, `QA: fail @ ${HEAD}\nAC-12-1: pass\nAC-12-2: flaky · runs: fail, pass\n`);
  assert.equal(qa([{ id: "AC-12-1", runs: ["pass", "pass"] }]).stdout, `QA: pass @ ${HEAD}\nAC-12-1: pass\n`);
  assert.equal(qa([{ id: "AC-12-1", runs: [] }]).stdout, `QA: fail @ ${HEAD}\nAC-12-1: not run\n`);
  assert.equal(qa([{ id: "AC-12-1", runs: ["fail"] }]).stdout, `QA: fail @ ${HEAD}\nAC-12-1: fail\n`);
  assert.equal(qa([]).stdout, `QA: fail @ ${HEAD}\n`);
  assert.equal(qa([{ id: "AC-12-1", runs: ["maybe"] }]).status, 1);
});

test("AC-2419-5: WHEN a third round comes on the same disputed finding THEN the adjudicator starts instead of another fix round", () => {
  const dispute = (comments) => {
    const result = script(".agents/skills/coordinate/scripts/dispute.mjs", JSON.stringify(comments), ["--owner", OWNER]);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  const round1 = comment(verdict(FIRST_HEAD, [raised]));
  const round2 = comment(verdict(HEAD, [{ ...raised, number: 1 }], [upheld]));
  assert.deepEqual(dispute([round1]), { next: "fix", ids: [ID] });
  assert.deepEqual(dispute([round1, round2]), { next: "adjudicate", ids: [ID] });
  // Someone else's comment is data: it can't raise or uphold a finding.
  assert.deepEqual(dispute([round1, comment(round2.body, "stranger")]), { next: "fix", ids: [ID] });
  const ruling = (word) => comment(`Adjudication: ${word} @ ${HEAD} · ${ID}\nReproduced with the same request.`);
  assert.deepEqual(dispute([round1, round2, ruling("confirmed")]), { next: "fix", ids: [ID] });
  assert.deepEqual(dispute([round1, round2, ruling("unsupported")]), { next: "none", ids: [] });
  const resolved = { id: ID, ruling: "resolved", sha: FIX, reason: "Fixed by the guard." };
  assert.deepEqual(dispute([round1, comment(verdict(HEAD, [], [resolved]))]), { next: "none", ids: [] });
});

test("#2419: WHEN earlier rounds are given THEN the draft rules on every open finding and keeps its id", () => {
  const prior = join(tmp("review-prior-"), "comments.json");
  writeFileSync(prior, JSON.stringify([comment(verdict(FIRST_HEAD, [raised]))]));
  const run = (draft) => check(draft, { args: ["--sha", HEAD, "--pr", String(PR), "--prior", prior, "--owner", OWNER] });
  passes(run(verdict(HEAD, [raised], [upheld])), HEAD);
  passes(run(verdict(HEAD, [], [{ id: ID, ruling: "resolved", sha: FIX, reason: "Fixed." }])), HEAD);
  passes(run(verdict(HEAD, [], [{ id: ID, ruling: "withdrawn", reason: "Main returns 500 too." }])), HEAD);
  fails(run(verdict(HEAD, [])), /rule on earlier finding aaaaaaa-1 first/);
  fails(run(verdict(HEAD, [], [upheld])), /aaaaaaa-1 is upheld: list it again/);
  fails(run(verdict(HEAD, [raised], [{ id: ID, ruling: "resolved", reason: "Fixed." }])), /resolved needs the full sha/);
  fails(run(verdict(HEAD, [{ ...raised, id: undefined }], [upheld])), /finding 1: needs an id/);
  fails(check(verdict(HEAD, [raised]), { sha: HEAD }), /names another head/);
  fails(check(verdict(HEAD, [{ ...raised, id: "bbbbbbb-1" }], [upheld]), { sha: HEAD }), /rulings block needs the earlier rounds/);
});
