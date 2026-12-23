// Tests for dispatcher.mjs (#2331): a plain script claims safe ready work, never two overlapping fences, and keeps a
// slot for review or fix work while a pull request waits.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";
import { dispatch } from "../../.agents/skills/coordinate/scripts/dispatcher.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/dispatcher.mjs", import.meta.url));
const NOW = "2026-12-18T08:00:00Z";

/** An open issue by the owner: ready, normal lane, with acceptance IDs and the given Modules line. */
function issue(number, modules, { labels = ["status:ready", "lane:normal"], author = "owner", extra = "" } = {}) {
  const body = [`## Goal\nDo #${number}.`, `- [ ] \`auto\` AC-${number}-1: WHEN it runs THEN it works.`,
    modules === null ? "" : `Modules: ${modules}`, extra].join("\n");
  return { number, body, labels: labels.map((name) => ({ name })), author: { login: author } };
}

const snapshot = (over = {}) => ({ now: NOW, slots: 3, trusted: ["owner"], issues: [], inFlight: [], pullRequests: [], ...over });

test("AC-2331-1: WHEN the dispatcher runs without a PM THEN it claims only authorised, single-app, non-risky issues with acceptance IDs", () => {
  const issues = [
    issue(1, "src/a"),
    issue(2, "src/b", { author: "stranger" }),
    issue(3, "src/c", { labels: ["status:ready", "lane:risky"] }),
    issue(4, "src/d", { labels: ["status:ready", "lane:normal", "app:web", "app:mobile"] }),
    issue(5, "src/e", { labels: ["status:ready", "lane:normal", "cross-app"] }),
    { ...issue(6, "src/f"), body: "Modules: src/f\n\n```md\n- [ ] `auto` AC-6-1: WHEN it runs THEN it works.\n```" },
    issue(7, "src/g", { labels: ["status:ready", "lane:normal", "needs-human"] }),
    issue(8, "src/h", { labels: ["status:ready"] }),
    issue(9, null),
    issue(10, "src/j", { labels: ["lane:normal"] }),
    issue(11, "src/k", { labels: ["status:ready", "lane:tiny", "app:web"] }),
  ];
  const plan = dispatch(snapshot({ slots: 5, issues }));
  assert.deepEqual(plan.claim, [1, 11]);
  assert.deepEqual(plan.exceptions.map((e) => e.issue), [2, 3, 4, 5, 6, 7, 8, 9]);
  assert.match(plan.exceptions.find((e) => e.issue === 2).reason, /not a trusted account/);
  assert.match(plan.exceptions.find((e) => e.issue === 3).reason, /risky lane/);
  assert.match(plan.exceptions.find((e) => e.issue === 4).reason, /more than one app/);
  assert.match(plan.exceptions.find((e) => e.issue === 6).reason, /no acceptance IDs/);
  assert.ok(plan.exceptions.every((e) => e.at === NOW));
});

test("AC-2331-1: WHEN a decision is open or its source is unverified THEN the issue goes to the PM", () => {
  const source = "docs/decisions/2331-1.md";
  const issues = [
    issue(1, "src/a", { extra: "## Decisions\n- Choose format · open" }),
    issue(2, "src/b", { extra: `## Decisions\n- Use JSON · source: ${source}` }),
    issue(3, "src/c", { extra: "## Decisions\n- Use JSON" }),
  ];
  const plan = dispatch(snapshot({ issues, verifiedDecisionSources: [source] }));
  assert.deepEqual(plan.claim, [2]);
  assert.deepEqual(plan.exceptions.map((e) => e.issue), [1, 3]);
  assert.match(plan.exceptions[0].reason, /Open decision.*Choose format/);
  assert.match(plan.exceptions[1].reason, /Decision without a source/);
  const unverified = dispatch(snapshot({ issues: [issues[1]] }));
  assert.deepEqual(unverified.claim, []);
  assert.match(unverified.exceptions[0].reason, /Decision source not found/);
});

test("AC-2331-1: WHEN the plain script runs on a snapshot from stdin THEN it prints the plan with no PM or GitHub call", () => {
  const input = JSON.stringify(snapshot({ issues: [issue(1, "src/a")] }));
  const result = spawnSync(process.execPath, [SCRIPT], { env: safeEnv(), input, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).claim, [1]);
  const bad = spawnSync(process.execPath, [SCRIPT], { env: safeEnv(), input: "{\"slots\": \"x\"}", encoding: "utf8" });
  assert.equal(bad.status, 2);
});

test("AC-2331-2: WHEN two issues have overlapping file scopes or overlap work in progress THEN it never claims both", () => {
  const issues = [
    issue(1, "src/shared"),
    issue(2, "src/shared/list.ts"),
    issue(3, "src/busy"),
    issue(4, "src/busy/row.ts", { labels: ["status:in-progress", "lane:normal"] }),
    issue(5, "src/review"),
    issue(6, "src/review", { labels: ["lane:normal"] }),
    issue(7, "src/free"),
    issue(8, "src/branch-only"),
    issue(9, "src/pr-only"),
  ];
  const plan = dispatch(snapshot({
    slots: 6, issues,
    inFlight: [{ issue: 4, kind: "build", branch: "feat/4-busy", files: ["src/branch-only/item.js"] }],
    pullRequests: [
      { number: 60, issue: 6, state: "changes-requested", branch: "feat/6-review", files: ["src/pr-only/item.js"] },
    ],
  }));
  assert.deepEqual(plan.claim, [1, 7]);
  assert.deepEqual(plan.waiting.map((w) => w.issue), [2, 3, 5, 8, 9]);
  assert.match(plan.waiting.find((w) => w.issue === 2).reason, /#2 and #1 both name module/);
  assert.match(plan.waiting.find((w) => w.issue === 3).reason, /#3 and #4/);
  assert.match(plan.waiting.find((w) => w.issue === 5).reason, /#5 and #6/);
  assert.match(plan.waiting.find((w) => w.issue === 8).reason, /feat\/4-busy already changes src\/branch-only\/item.js/);
  assert.match(plan.waiting.find((w) => w.issue === 9).reason, /feat\/6-review already changes src\/pr-only\/item.js/);
});

test("AC-2331-2: WHEN work in flight has a truncated file list THEN its overlap is unknown", () => {
  const plan = dispatch(snapshot({
    issues: [issue(1, "src/a"), issue(8, "src/b", { labels: [] })],
    inFlight: [{ issue: 8, kind: "build", branch: "feat/8-build", files: ["src/b/item.js"], capped: true }],
    pullRequests: [{ number: 80, issue: 8, state: "changes-requested" }],
  }));
  assert.deepEqual(plan.claim, []);
  assert.match(plan.waiting[0].reason, /feat\/8-build.*overlap is unknown/);
});

test("AC-2331-2: WHEN work in flight has no known fence THEN nothing is claimed beside it", () => {
  const plan = dispatch(snapshot({ issues: [issue(1, "src/a"), issue(8, null, { labels: [] })], inFlight: [{ issue: 8, kind: "build" }] }));
  assert.deepEqual(plan.claim, []);
  assert.match(plan.waiting[0].reason, /#8 is in flight with no Modules line/);
});

test("AC-2331-2: WHEN an issue has a start dependency THEN it waits, and Related or Blocks merge allows a start", () => {
  const issues = [
    issue(1, "src/a"),
    issue(2, "src/b", { extra: "Depends on: #1" }),
    issue(3, "src/c", { extra: "Related: #1" }),
    issue(4, "src/d", { extra: "## Dependencies\n- **Blocks merge:** #1" }),
    issue(5, "src/e", { extra: "## Dependencies\n- **Blocks start:** #10\nDepends on: #1" }),
    issue(6, "src/f", { extra: "## Dependencies\n- **Blocks start:** #1" }),
    issue(10, "src/g", { labels: [] }),
  ];
  const plan = dispatch(snapshot({ issues }));
  assert.deepEqual(plan.claim, [1, 3, 4]);
  assert.deepEqual(plan.waiting, [
    { issue: 2, reason: "it depends on open #1", at: NOW },
    { issue: 5, reason: "it depends on open #1, #10", at: NOW },
    { issue: 6, reason: "it depends on open #1", at: NOW },
  ]);
});

test("AC-2331-3: WHEN a pull request awaits review THEN at least one slot stays available for reviews or fixes", () => {
  const issues = [issue(1, "src/a"), issue(2, "src/b"), issue(3, "src/c"), issue(9, "src/pr", { labels: ["lane:normal"] })];
  const plan = dispatch(snapshot({ slots: 3, issues, pullRequests: [{ number: 90, issue: 9, state: "awaiting-review" }] }));
  assert.deepEqual(plan.reviews, [90]);
  assert.deepEqual(plan.claim, [1]);
  assert.equal(plan.freeSlots, 1);
  assert.match(plan.waiting.find((w) => w.issue === 2).reason, /kept for review or fix work/);

  const merging = dispatch(snapshot({ slots: 2, issues, pullRequests: [{ number: 90, issue: 9, state: "awaiting-merge" }] }));
  assert.deepEqual(merging.merges, [90]);
  assert.deepEqual(merging.claim, [1]);
  assert.equal(merging.freeSlots, 1);
});

test("AC-2331-3: WHEN a sweep has a waiting review THEN it starts that review before any new build", () => {
  const issues = [issue(1, "src/a"), issue(9, "src/pr", { labels: ["lane:normal"] })];
  const plan = dispatch(snapshot({ slots: 1, issues, pullRequests: [{ number: 90, issue: 9, state: "awaiting-review" }] }));
  assert.deepEqual(plan.reviews, [90]);
  assert.deepEqual(plan.claim, []);
  assert.equal(plan.waiting[0].reason, "no free slot");
});

test("AC-2331-4: WHEN the dispatcher reads the same queue and occupied slots twice THEN it makes the same selection both times", () => {
  const issues = [
    issue(4, "src/a", { labels: ["status:ready", "lane:normal", "priority:p2"] }),
    issue(2, "src/a/b", { labels: ["status:ready", "lane:normal", "priority:p2"] }),
    issue(3, "src/c", { labels: ["status:ready", "lane:normal", "priority:p1"] }),
    issue(5, "src/d", { extra: "Depends on: #4" }),
    issue(9, "src/z", { labels: ["status:in-progress", "lane:normal"] }),
  ];
  const input = snapshot({ slots: 4, issues, inFlight: [{ issue: 9, kind: "build" }] });
  const first = dispatch(structuredClone(input));
  const second = dispatch({ ...structuredClone(input), issues: [...structuredClone(issues)].reverse() });
  assert.deepEqual(second, first);
  // p1 first; then at p2 the longest remaining chain: #4 unblocks #5, so it goes before #2, which then clashes with it.
  assert.deepEqual(first.claim, [3, 4]);
  assert.deepEqual(first.waiting.map((w) => w.issue), [2, 5]);
});

test("AC-2443-2: WHEN a higher-priority ready row carries a hold label THEN only its eligible peer can start", () => {
  const ready = (labels) => ["status:ready", "lane:normal", ...labels];
  for (const hold of ["deferred:post-mvp", "status:blocked", "needs-human", "on-hold", "agent-working"]) {
    for (const order of [[hold, "priority:p0"], ["priority:p0", hold]]) {
      const held = issue(1, "src/a", { labels: ready(order) });
      const peer = issue(2, "src/b", { labels: ready(["priority:p2"]) });
      const plan = dispatch(snapshot({ slots: 1, issues: [held, peer] }));
      assert.deepEqual(plan.claim, [2], `${hold} (${order.join(", ")}): only the eligible peer starts`);
      assert.deepEqual(plan.exceptions, [{ issue: 1, reason: `it is labelled ${hold}`, at: NOW }], hold);
    }
    // Removing the label makes the previously skipped row win the one slot again.
    const released = issue(1, "src/a", { labels: ready(["priority:p0"]) });
    const peer = issue(2, "src/b", { labels: ready(["priority:p2"]) });
    const plan = dispatch(snapshot({ slots: 1, issues: [released, peer] }));
    assert.deepEqual(plan.claim, [1], `${hold} removed: the higher-priority row starts`);
    assert.deepEqual(plan.waiting.map((w) => w.issue), [2], hold);
    assert.deepEqual(plan.exceptions, [], hold);
  }
});

test("discard a hosted proof edge, retain open code and never infer a proof from test prose", () => {
  const marker = issue(16, "host", { extra: "**Kind:** proof-only" });
  const send = issue(17, "send", { extra: "- **Blocks start:** #16" });
  const subscribe = issue(18, "subscribe", { extra: "Depends on: #16, #17" });
  const input = snapshot({ issues: [marker, send, subscribe] });
  const plan = dispatch(input);
  assert.deepEqual(plan.claim, [17]);
  assert.deepEqual(plan.proofs, [16]);
  assert.deepEqual(plan.waiting, [{ issue: 18, reason: "it depends on open #17", at: NOW }]);
  assert.deepEqual(plan.removedProofEdges, [{ issue: 17, proof: 16 }, { issue: 18, proof: 16 }]);
  for (const other of [
    issue(16, "host", { extra: "Proof — live test\n```\nKind: proof-only\n```" }),
    issue(16, "host", { author: "outside", extra: "Kind: proof-only" }),
  ]) assert.ok(dispatch(snapshot({ issues: [other, send] })).waiting.some((w) => w.issue === 17));
});

test("refill approved work before the last claim and keep fix-now independent of the list", () => {
  const issues = [issue(1, "a"), issue(2, "b"), issue(3, "c"),
    issue(4, "d", { labels: ["fix-now", "lane:normal"] }),
    issue(5, "e", { labels: ["fix-now", "lane:normal", "on-hold"] })];
  const input = snapshot({ slots: 1, issues, approvedPlan: [1, 2] });
  const first = dispatch(input);
  assert.deepEqual(first.approved, [1, 2]);
  assert.deepEqual(first.claim, [4]);
  assert.deepEqual(dispatch({ ...input, approvedPlan: [] }).claim, [4]);
  const next = dispatch({ ...input, issues: issues.slice(0, 3), approvedPlan: [1, 2, 3] });
  assert.deepEqual(next.claim, [1]);
  assert.deepEqual(next.approved, [1, 2, 3]);
});

test("warn about idle capacity with ready work, never a busy builder or a blocked queue", () => {
  const work = issue(1, "a");
  const held = issue(2, "b", { labels: ["status:ready", "lane:normal", "deferred:later"] });
  const blocked = issue(3, "c", { extra: "Depends on: #2" });
  const input = snapshot({ slots: 1, issues: [work, held, blocked] });
  assert.match(dispatch(input).warning, /idle.*#1/i);
  assert.equal(dispatch({ ...input, issues: [held, blocked] }).warning, null);
  assert.equal(dispatch({ ...input, inFlight: [{ issue: 1, kind: "build" }] }).warning, null);
  assert.equal(dispatch({ ...input, slots: 0 }).warning, null);
});

test("proof follows its code and cannot occupy a builder or release a hold", () => {
  const proof = issue(20, "device", { labels: ["proof-only", "status:ready", "lane:normal"], extra: "Depends on: #19" });
  const code = issue(19, "sender");
  const other = issue(21, "reply", { extra: "Depends on: #20" });
  const input = snapshot({ issues: [code, proof, other], slots: 2 });
  assert.deepEqual(dispatch(input).proofs, []);
  assert.deepEqual(dispatch(input).claim, [19, 21]);
  const held = { ...proof, labels: [...proof.labels, { name: "needs-human" }] };
  const next = dispatch({ ...input, issues: [held, other] });
  assert.deepEqual(next.proofs, []);
  assert.deepEqual(next.claim, [21]);
});

test("an observation with no files is separate from builder capacity and supply", () => {
  const proof = issue(20, null, { extra: "Kind: proof-only" });
  const result = dispatch(snapshot({ issues: [proof] }));
  assert.deepEqual(result.proofs, [20]);
  assert.deepEqual(result.approved, []);
  assert.equal(result.warning, null);
  assert.equal(result.freeSlots, 3);
});

test("a running device proof neither takes a builder nor gets sent twice", () => {
  const proof = issue(20, null, { extra: "Kind: proof-only" });
  const code = issue(21, "send", { extra: "Blocks start: #20" });
  const input = snapshot({ slots: 1, issues: [proof, code], inFlight: [{ issue: 20, kind: "proof" }] });
  const result = dispatch(input);
  assert.deepEqual(result.claim, [21]);
  assert.deepEqual(result.proofs, []);
  const building = dispatch({ ...input, inFlight: [{ issue: 20, kind: "build" }] });
  assert.deepEqual(building.claim, []);
});
