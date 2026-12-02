import assert from "node:assert/strict";
import { closeSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { parseLine, toLine } from "../src/insights-record.mjs";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const sha = "a".repeat(40);
const main = "b".repeat(40);
const insights = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/insights.mjs", import.meta.url));
const skill = new URL("../../.agents/skills/pr-review/SKILL.md", import.meta.url);
const review = {
  v: 1, kind: "review", at: "2026-12-01T14:00:00.000Z", pr: 40, sha, model: "unknown", effort: "unknown",
  round: 1, verdict: "changes", must: 2, nice: 0, categories: ["bugs", "tests"],
};
const regression = {
  severity: "must fix", category: "regression", location: "src/pager.mjs:42",
  expected: "Page 2 has 5 rows", actual: "Page 2 is empty",
  evidence: `Input page=2: main ${main} returned 5 rows, head ${sha} returned 0.`,
};
const missingTest = {
  severity: "must fix", category: "ac-without-real-test", location: "AC-40-1",
  expected: "The test checks the saved name", actual: "The test only checks HTTP 200",
  evidence: "For auto AC-40-1, test/save.test.mjs:18 still passes if the saved name is empty.",
};
const followUp = { severity: "nice to have", follow_up: "#41" };

function comment(record, summaries = record.findings?.map(({ severity }, index) => `${index + 1}. **${severity}** Example finding`) ?? []) {
  const verdict = record.verdict === "pass" ? "approve" : "request changes";
  return [`Code review: ${verdict} @ ${record.sha}`, "Needs the person: no", ...summaries, toLine(record)].join("\n");
}

function check(input, head = sha) {
  const cwd = tmp();
  const verdictFile = join(cwd, "verdict.md");
  const errorFile = join(cwd, "stderr");
  writeFileSync(verdictFile, input);
  const stdin = openSync(verdictFile, "r");
  const stderr = openSync(errorFile, "w");
  try {
    const result = spawnSync(process.execPath, [insights, "check-review", "--sha", head], {
      cwd, env: safeEnv({}, { cwd }), stdio: [stdin, "ignore", stderr], timeout: 5000,
    });
    assert.ifError(result.error);
    return { status: result.status, stderr: readFileSync(errorFile, "utf8") };
  } finally {
    closeSync(stderr);
    closeSync(stdin);
  }
}

test("AC-1177-1: two categorized, evidenced must-fix findings pass the coordinator's verdict check", () => {
  const record = { ...review, findings: [regression, missingTest] };
  const verdict = comment(record);
  const checked = check(verdict);
  assert.equal(checked.status, 0, checked.stderr);
  assert.deepEqual(parseLine(verdict), record);
  assert.notEqual(check(verdict, main).status, 0, "the verdict must cover the exact head");
  assert.notEqual(check(comment(record, ["1. **must fix** Only the first finding is shown"])).status, 0);
});

test("AC-1177-2: a missing category or evidence on the second must-fix finding names finding 2", () => {
  for (const field of ["category", "evidence"]) {
    const second = { ...missingTest };
    delete second[field];
    const verdict = comment({ ...review, findings: [regression, second] });
    const checked = check(verdict);
    assert.notEqual(checked.status, 0);
    assert.match(checked.stderr, new RegExp(`finding 2:.*${field}`));
    assert.equal(parseLine(verdict), null, "a malformed new record cannot be harvested");
  }
});

test("AC-1177-3: an approval with linked follow-ups passes the coordinator's verdict check", () => {
  const record = { ...review, verdict: "pass", must: 0, nice: 1, findings: [followUp] };
  const checked = check(comment(record));
  assert.equal(checked.status, 0, checked.stderr);
  const unlinked = check(comment({ ...record, findings: [{ severity: "nice to have" }] }));
  assert.notEqual(unlinked.status, 0);
  assert.match(unlinked.stderr, /finding 1:.*follow_up/);
  const empty = check(comment({ ...record, nice: 0, findings: [] }));
  assert.equal(empty.status, 0, empty.stderr);
});

test("AC-1177-4: a mandatory stop passes without a normal-lane category", () => {
  for (const stop of ["critical-finding", "failed-required-guard"]) {
    const finding = {
      severity: "must fix", stop, location: "scripts/guard.mjs:12",
      expected: "Required guard exits 0", actual: "Required guard exits 1",
      evidence: `Guard reported an unverified review on head ${sha}.`,
    };
    const checked = check(comment({ ...review, must: 1, findings: [finding] }));
    assert.equal(checked.status, 0, checked.stderr);
    const downgraded = check(comment({
      ...review, verdict: "pass", must: 0, nice: 1, findings: [{ ...followUp, stop }],
    }));
    assert.notEqual(downgraded.status, 0);
    assert.match(downgraded.stderr, /finding 1: a mandatory stop must be marked must fix/);
  }
});

test("AC-1177-5: the normal-lane rule states all five blockers and the evidence each needs", () => {
  const normal = readFileSync(skill, "utf8").split("**Normal-lane merge rule.**")[1]?.split("\n\nPost **one comment**")[0];
  assert.ok(normal, "normal-lane merge rule");
  assert.match(normal, /Regression[^\n]*same input[^\n]*current main[^\n]*exact head[^\n]*both revisions[^\n]*worse/i);
  assert.match(normal, /Bypass of the change's claim[^\n]*trusted title[^\n]*AC[^\n]*explicit requirement[^\n]*reachable counterexample[^\n]*head/i);
  assert.match(normal, /AC without a real test[^\n]*auto[^\n]*missing test[^\n]*assertion[^\n]*pass[^\n]*broken/i);
  assert.match(normal, /Weakened test[^\n]*used to fail[^\n]*now passes[^\n]*raised time or CPU limit[^\n]*weakening[^\n]*trusted issue[^\n]*budget/i);
  assert.match(normal, /Broken check[^\n]*required check[^\n]*exact head[^\n]*observed failure[^\n]*cause/i);
});

test("AC-1177-6: old review records without per-finding categories still parse", () => {
  assert.deepEqual(parseLine(toLine(review)), review);
  const checked = check(comment(review));
  assert.notEqual(checked.status, 0);
  assert.match(checked.stderr, /findings.*required/);
});

test("AC-1177-2: an omitted evidence record names the must-fix finding with a colon", () => {
  const record = { ...review, must: 1, findings: [regression] };
  const verdict = comment(record, [
    "1. **must fix** Restore the second page",
    "2. **must fix**: Rename the Save button",
  ]);
  const checked = check(verdict);
  assert.equal(checked.status, 1);
  assert.match(checked.stderr, /finding 2: missing from the review record/);
});

test("AC-1177-2: evidence for one finding cannot stand in for another finding", () => {
  const summaries = ["1. **must fix** Restore the second page", "2. **must fix** Test the saved name"];
  const first = { ...regression, number: 1 };
  const second = { ...missingTest, number: 3 };
  const mismatched = check(comment({ ...review, findings: [first, second] }, summaries));
  assert.equal(mismatched.status, 1);
  assert.match(mismatched.stderr, /finding 2: missing from the review record/);
  assert.match(mismatched.stderr, /finding 3: review record has no numbered finding/);
  for (const findings of [[first, first], [regression, regression], [first, { ...first, number: 2 }]]) {
    const copied = check(comment({ ...review, findings }, summaries));
    assert.equal(copied.status, 1);
    assert.match(copied.stderr, /finding \d+: .*duplicates/);
  }
  assert.equal(check(comment({ ...review, findings: [{ ...second, number: 2 }, first] }, summaries)).status, 0);
});

test("AC-1177-1: quoted finding lines inside fenced evidence do not count", () => {
  const record = { ...review, findings: [regression, missingTest] };
  const verdict = comment(record, [
    "1. **must fix** Restore the second page",
    "   ```markdown",
    "   2. **must fix** A line quoted inside the first finding",
    "   ```",
    "",
    "````markdown",
    "2. **must fix** A line quoted as evidence",
    "```",
    "2. **must fix** Still inside the longer fence",
    "````",
    "",
    "~~~markdown",
    "2. **must fix** A line quoted inside tildes",
    "~~~~",
    "",
    "- ```markdown",
    "  2. **must fix** A line quoted in a list item",
    "2. **must fix** Test the saved name",
  ]);
  const checked = check(verdict);
  assert.equal(checked.status, 0, checked.stderr);
});

test("AC-1177-1: records inside blockquote fences do not count", () => {
  const record = { ...review, findings: [regression, missingTest] };
  const checked = check(comment(record, [
    "1. **must fix** Restore the second page",
    "> ```markdown",
    `> ${toLine(record)}`,
    "> ```",
    "2. **must fix** Test the saved name",
  ]));
  assert.equal(checked.status, 0, checked.stderr);
});

test("AC-1177-1: tab-indented evidence in a list fence leaves the real record visible", () => {
  const record = { ...review, findings: [regression, missingTest] };
  const checked = check(comment(record, [
    "1. **must fix** Restore the second page",
    "   ```markdown",
    "\t2. **must fix** An example inside the first finding",
    "   ```",
    "2. **must fix** Test the saved name",
  ]));
  assert.equal(checked.status, 0, checked.stderr);
});
