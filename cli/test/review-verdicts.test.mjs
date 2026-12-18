// #2419: a review records each AC at the head, unknown is never a pass, an AC test must be able to fail, and a change
// that loses test assertions needs the issue's authorization or a must fix.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { block, check, fails, footer, header, passes, PR, SHA } from "./check-review-fixtures.mjs";
import { tmp } from "./helpers.mjs";

const AC = "AC-2419-1";
const CONFIRMED = { ran: true, rejects_wrong: true, positive_control: true, independent_expected: true };
const passing = { id: AC, type: "auto", result: "pass", head: SHA, ...CONFIRMED };
const finding = (overrides = {}) => ({
  number: 1, kind: "must fix", category: "broken-check", id: `${SHA.slice(0, 7)}-1`, location: AC,
  expected: "The AC test runs on the head.", actual: "It did not run.", evidence: "The runner was not installed.", ...overrides,
});

function review(findings, { acs, lines = [] } = {}) {
  const must = findings.filter((f) => f.kind !== "nice to have").length;
  const verdict = must > 0 ? "changes" : "pass";
  const acsBlock = acs === undefined ? [] : ["```acs", JSON.stringify(acs, null, 2), "```", ""];
  return [header(verdict), ...lines, ...acsBlock, block(findings), footer({ verdict, must, nice: findings.length - must }), ""].join("\n");
}

// Same draft, forced to approve: the header and footer say pass whatever the findings say.
function approving(acs, lines = []) {
  return review([], { acs, lines });
}

test("AC-2419-1: WHEN a review run has a missing tool THEN that AC is unknown and the PR is held, never approved", () => {
  const unknown = { ...passing, result: "unknown", ran: false, rejects_wrong: false, positive_control: false, independent_expected: false,
    note: "vitest is not installed in the review sandbox" };
  fails(check(approving([unknown])), /AC-2419-1: is unknown, so the review cannot approve: unknown is never a pass/);
  fails(check(review([finding({ location: "AC-2419-2" })], { acs: [unknown] })), /AC-2419-1: is unknown: add a must fix finding/);
  fails(check(approving([{ ...passing, ran: false }])), /AC-2419-1: a pass needs ran true/);
  fails(check(approving([{ ...unknown, note: undefined }])), /AC-2419-1: a unknown needs a note/);
  fails(check(approving([{ ...passing, head: "d".repeat(40) }])), /AC-2419-1: head must be the reviewed head/);
  passes(check(review([finding()], { acs: [unknown] })));
  passes(check(approving([passing, { id: "AC-2419-4", type: "agent", result: "pass", head: SHA }])));
});

test("AC-2419-2: WHEN an AC promises filtered rows but its test only checks a file exists THEN the review requests changes naming the missing assertion", () => {
  const weak = { ...passing, result: "fail", rejects_wrong: false, note: "The test passes on a list that is not filtered." };
  const missing = finding({
    category: "ac-without-test", expected: "The test asserts the rows left after filtering, by value.",
    actual: "It only asserts the output file exists.", evidence: "It still passes with the filter removed.",
  });
  fails(check(approving([{ ...passing, rejects_wrong: false }])), /AC-2419-1: a pass needs rejects_wrong true/);
  fails(check(approving([weak])), /cannot approve/);
  fails(check(review([{ ...missing, category: "bypass" }], { acs: [weak] })), /its finding needs category ac-without-test/);
  fails(check(review([{ ...missing, location: "AC-2419-10" }], { acs: [weak] })), /add a must fix finding whose location is AC-2419-1/);
  passes(check(review([missing], { acs: [weak] })));
});

const REMOVED = [
  "diff --git a/cli/test/list.test.mjs b/cli/test/list.test.mjs",
  "--- a/cli/test/list.test.mjs",
  "+++ b/cli/test/list.test.mjs",
  "@@ -10,4 +10,3 @@ test(\"lists rows\", () => {",
  "   const rows = list(filter);",
  "-  assert.equal(rows.length, 2);",
  "   assert.ok(rows);",
  "",
].join("\n");

function withDiff(diff) {
  const path = join(tmp("review-diff-"), "change.diff");
  writeFileSync(path, diff);
  return { args: ["--sha", SHA, "--pr", String(PR), "--diff", path] };
}

test("AC-2419-3: WHEN a PR removes an assertion without an authorized-by line THEN check-review rejects it", () => {
  const file = "cli/test/list.test.mjs";
  fails(check(approving([passing]), withDiff(REMOVED)), /cli\/test\/list\.test\.mjs loses test assertions/);
  fails(check(approving([passing], [`Authorized by: ${file} · guard: the row count`, ""]), withDiff(REMOVED)), /loses test assertions/);
  const authorized = `Authorized by: ${file} · guard: the exact row count · issue: "Drop the row count check; the filter owns it."`;
  passes(check(approving([passing], [authorized, ""]), withDiff(REMOVED)));
  const weakened = finding({ category: "weakened-test", location: `${file}:13`, expected: "The row count is still asserted." });
  passes(check(review([weakened]), withDiff(REMOVED)));

  // Controls: a changed assertion, a removal outside tests and a deleted line that isn't an assertion lose no guard.
  passes(check(approving([passing]), withDiff(REMOVED.replace("   assert.ok(rows);", "+  assert.equal(rows.length, 3);"))));
  passes(check(approving([passing]), withDiff(REMOVED.replaceAll("cli/test/list.test.mjs", "cli/src/list.mjs"))));
  passes(check(approving([passing]), withDiff(REMOVED.replace("-  assert.equal(rows.length, 2);", "-  const unused = 1;"))));
});
