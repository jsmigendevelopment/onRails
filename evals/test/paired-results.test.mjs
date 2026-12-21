// paired-results (#3658 slice 5): the adapter that turns an external runner's attempt deliveries into one comparable
// result per assigned issue. Expected values come from the issue's acceptance checks, never from the adapter's code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { collectResults } from "../lib/paired-results.mjs";

const dig = (c) => `sha256:${c.repeat(64)}`;
const sha = (c) => c.repeat(40);
// Two exports of one frozen issue, as slice 1's replay manifest gives them: the task digest and the issue digest.
const TASK = { digest: dig("a"), issue: { number: 3658, slice: 5, digest: dig("1") } };
const TREE = { A: sha("1"), B: sha("2") };
const PATCH = { A: dig("3"), B: dig("4") };

const evidence = (candidate, outcome, extra = {}) => ({ outcome, candidate, receipt: dig("e"), ...extra });
const grades = (candidate, { hidden = true, regression = true, gate = true, review = true, adherence = true } = {}) => ({
  hidden: evidence(candidate, hidden, { grader: dig("9") }),
  regression: evidence(candidate, regression, { grader: dig("8") }),
  gate: evidence(candidate, gate),
  review: evidence(candidate, review, { reviewer: "reviewer-login" }),
  adherence: evidence(candidate, adherence),
});
const usage = { costUsd: 0.5, inputTokens: 1000, outputTokens: 200, wallMs: 60000 };
const attempt = ({ arm, pair = "pair-1", replicate = 1, n = 1, pilot = false, tree = TREE[arm], patch = PATCH[arm], ...rest }) => {
  const candidate = { tree, patch };
  return { schema: "onrails/replay-attempt", version: 1, task: TASK.digest, pair, arm, replicate, attempt: n, pilot,
    status: "submitted", candidate, grades: grades(candidate), usage, reason: null, ...rest };
};
const onlyResult = (deliveries) => {
  const out = collectResults(deliveries, { tasks: [TASK] });
  assert.equal(out.results.length, 1, "one analysis identity for the one underlying issue");
  return out.results[0];
};

test("AC-1: WHEN an assigned pair is delivered twice, including repeated pilot attempts, THEN the export retains its attempt history and gives the underlying issue one analysis identity", () => {
  const pair = [attempt({ arm: "A" }), attempt({ arm: "B" })];
  const pilots = [1, 2].flatMap((n) => [attempt({ arm: "A", pair: "pilot-1", pilot: true, n }), attempt({ arm: "B", pair: "pilot-1", pilot: true, n })]);
  const once = collectResults([...pilots, ...pair], { tasks: [TASK] });
  const twice = collectResults([...pilots, ...pair, ...pair.map((d) => structuredClone(d)), ...pilots], { tasks: [TASK] });

  assert.equal(twice.results.length, 1);
  assert.deepEqual(twice, once, "a duplicate delivery changes nothing");
  const [result] = twice.results;
  assert.equal(result.certified, true);
  assert.equal(result.pair, "pair-1");
  assert.equal(result.history.length, 6, "two assigned attempts and four pilot attempts, each once");
  assert.equal(result.history.filter((h) => h.pilot).length, 4);
  for (const arm of ["A", "B"]) assert.equal(result.arms[arm].replicates.length, 1, "pilot attempts never become extra replicates");
});

test("AC-2: WHEN a first handoff fails a hidden case and a later repair passes THEN first-handoff correctness remains false while later acceptance and repair effort remain visible", () => {
  const failed = attempt({ arm: "A" });
  failed.grades = grades(failed.candidate, { hidden: false });
  const repair = attempt({ arm: "A", n: 2, tree: sha("5"), patch: dig("5"), usage: { costUsd: 0.25, inputTokens: 400, outputTokens: 100, wallMs: 30000 } });
  const result = onlyResult([repair, failed, attempt({ arm: "B" })]);

  assert.equal(result.certified, true);
  const [a] = result.arms.A.replicates;
  assert.equal(a.firstHandoff.correct, false, "the best patch is not scored");
  assert.equal(a.firstHandoff.hidden, false);
  assert.equal(a.firstHandoff.tree, sha("1"), "the first submitted tree stays frozen");
  assert.equal(a.firstHandoff.patch, dig("3"));
  assert.ok(Object.isFrozen(a.firstHandoff));
  assert.equal(a.acceptedAt, 2, "the repair's acceptance stays visible");
  assert.equal(a.repairs, 1);
  assert.deepEqual(a.repairUsage, { costUsd: 0.25, inputTokens: 400, outputTokens: 100, wallMs: 30000, unknown: [] });
  const [b] = result.arms.B.replicates;
  assert.equal(b.firstHandoff.correct, true);
  assert.equal(b.acceptedAt, 1);
  assert.equal(b.repairs, 0);
});
