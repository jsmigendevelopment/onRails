// #2443 slice 3: dispatch.md's worked example for a PM reconciling a frozen ready row. The example is checked against a
// fixed two-row fixture and its reactivated version by the rule the reference itself states, never by running
// ready-queue.mjs or dispatcher.mjs: the PM reads the prose, so the prose has to give the right answer on its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const FILE = "coordinate/references/dispatch.md";

const FIXTURE = [
  { number: 101, labels: [{ name: "status:ready" }, { name: "priority:p1" }, { name: "deferred:post-mvp" }] },
  { number: 102, labels: [{ name: "status:ready" }, { name: "priority:p2" }] },
];
// The same rows once the person or the CTO lifts the deferral.
const REACTIVATED = FIXTURE.map((row) => ({ ...row, labels: row.labels.filter(({ name }) => !name.startsWith("deferred:")) }));

/** The example's rule line, JSON rows and outcome paragraph, read from one tree's dispatch.md. */
function example(tree) {
  const text = readFileSync(join(REPO, tree, FILE), "utf8");
  const start = text.indexOf("**Count only eligible rows**");
  assert.ok(start >= 0, `${tree}/${FILE} has the eligible-rows example`);
  const rest = text.slice(start);
  const rule = rest.slice(0, rest.indexOf("\n"));
  const block = rest.match(/```json\n([\s\S]*?)```/);
  assert.ok(block, `${tree}/${FILE} shows the example rows as JSON`);
  const after = rest.slice(block.index + block[0].length).trim();
  const outcome = after.slice(0, after.indexOf("\n"));
  return { rule, rows: JSON.parse(block[1]), outcome };
}

/** Applies the rule as the reference words it: status:ready, and none of the named holds or a deferred: label. */
function eligibleByRule(rule, rows) {
  const holds = rule.slice(rule.indexOf("none of"), rule.indexOf(" label.")).match(/`([^`]+)`/g).map((s) => s.slice(1, -1));
  assert.ok(holds.includes("deferred:"), "the rule names the deferred: family");
  const held = (name) => holds.some((hold) => (hold.endsWith(":") ? name.startsWith(hold) : name === hold));
  return rows.filter(({ labels }) => {
    const names = labels.map(({ name }) => name);
    return names.includes("status:ready") && !names.some(held);
  });
}

const priority = (row) => row.labels.map(({ name }) => name).find((name) => name.startsWith("priority:"));
const first = (rows) => [...rows].sort((a, b) => priority(a).localeCompare(priority(b)))[0];

test("AC-2443-3: WHEN a PM follows the worked example for two ready rows, one deferred THEN the example gives one available job and names the eligible candidate", () => {
  for (const tree of TREES) {
    const { rule, rows, outcome } = example(tree);
    assert.deepEqual(rows, FIXTURE, `${tree}: the example shows the fixed two-row fixture`);

    const eligible = eligibleByRule(rule, rows);
    assert.deepEqual(eligible.map(({ number }) => number), [102], `${tree}: the rule leaves one eligible row`);
    assert.match(outcome, /one job is available: #102, the eligible candidate/, `${tree}: the example names #102`);
    assert.match(outcome, /`ready=1` against a threshold of 2: `request-planning`/, `${tree}: one lane counts ready=1`);

    const back = eligibleByRule(rule, REACTIVATED);
    assert.deepEqual(back.map(({ number }) => number), [101, 102], `${tree}: the reactivated rows both count`);
    assert.equal(first(back).number, 101, `${tree}: the higher priority starts first once reactivated`);
    assert.match(outcome, /Once the deferral is lifted, both rows count: `ready=2`, `enough`, and #101 starts first/);
  }
});

test("AC-2443-3 catches: instructions that count raw labels or require removing a hold", () => {
  for (const tree of TREES) {
    const { rule, rows, outcome } = example(tree);
    // Counting raw status:ready labels would give 2 here, and the example has to say 1.
    const raw = rows.filter(({ labels }) => labels.some(({ name }) => name === "status:ready")).length;
    assert.equal(raw, 2);
    assert.doesNotMatch(outcome, /`ready=2` against/, `${tree}: the frozen case never counts the raw labels`);
    assert.match(rule, /Never count raw `status:ready` labels/, `${tree}: the rule forbids raw counts`);
    // The eligible candidate is found with the hold still on: the PM never takes it off to make a row start.
    assert.match(rule, /never take a hold off to make a row start/, `${tree}: the rule keeps the hold on`);
    assert.ok(rows[0].labels.some(({ name }) => name === "deferred:post-mvp"), "the example keeps #101 deferred");
  }
});
