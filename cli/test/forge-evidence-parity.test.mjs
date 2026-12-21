// #3619 slice 1, AC-1: equivalent current evidence from two fixture forge adapters gives the same normalized record,
// decision and reason codes. The adapters are synthetic (forge-evidence-fakes.mjs); nothing reads a real forge.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BASE, HEAD, forgeDecision, normalizeEvidence, scenario, trusted, viaBoth } from "./forge-evidence-fakes.mjs";

const same = (s, mode) => {
  const [[, hub], [, lab]] = viaBoth(s);
  const a = forgeDecision(hub, { trusted, mode });
  const b = forgeDecision(lab, { trusted, mode });
  assert.deepEqual(a, b, "both adapters give the same decision for the same facts");
  assert.deepEqual(normalizeEvidence(hub, { trusted }), normalizeEvidence(lab, { trusted }), "and the same normalized record");
  return a;
};

test("AC-1: WHEN two fixture adapters supply equivalent current evidence THEN both produce the same normalized decision and reason codes", async (t) => {
  await t.test("approved, checks passing, gate mode: both merge", () => {
    assert.deepEqual(same(scenario(), "gate"), { merge: true, codes: [], reasons: [] });
  });
  await t.test("approved, audit mode: both merge", () => {
    assert.equal(same(scenario(), "audit").merge, true);
  });
  await t.test("no review: both hold with review-missing", () => {
    assert.deepEqual(same(scenario({ reviews: [] }), "gate").codes, ["review-missing"]);
  });
  await t.test("changes requested: both hold with review-changes", () => {
    const d = same(scenario({ reviews: [{ who: "maintainer", what: "request-changes", at: HEAD }] }), "gate");
    assert.deepEqual(d.codes, ["review-changes", "review-missing"]);
  });
  await t.test("a check failed, gate mode: both hold with evidence-failed", () => {
    const d = same(scenario({ checks: [{ name: "npm run build", ok: "fail", at: HEAD, on: BASE }, { name: "npm run typecheck", ok: "pass", at: HEAD, on: BASE }] }), "gate");
    assert.equal(d.merge, false);
    assert.ok(d.codes.includes("evidence-failed"), d.codes.join(", "));
  });
  await t.test("a conflict: both hold with merge-conflict", () => {
    assert.deepEqual(same(scenario({ mergeable: false }), "gate").codes, ["merge-conflict"]);
  });
  await t.test("a later approval by a second trusted reviewer after one's request for changes: both keep the request", () => {
    const d = same(scenario({ reviews: [{ who: "maintainer", what: "request-changes", at: HEAD }, { who: "second", what: "approve", at: HEAD }] }), "gate");
    assert.deepEqual(d.codes, ["review-changes"]);
  });
  await t.test("a reviewer's own later approval replaces their request for changes in both", () => {
    const d = same(scenario({ reviews: [{ who: "maintainer", what: "request-changes", at: HEAD }, { who: "maintainer", what: "approve", at: HEAD }] }), "gate");
    assert.equal(d.merge, true);
  });
});

test("AC-1: an adapter-specific approval rule can't make one forge approve what the other doesn't", async (t) => {
  // The pull-request forge marks its untrusted author OWNER. Its adapter drops that claim, so trust is the caller's.
  const s = scenario({ reviews: [{ who: "drive-by", what: "approve", at: HEAD }] });
  const [[, hub], [, lab]] = viaBoth(s);
  await t.test("an untrusted reviewer the forge calls OWNER approves nothing in either", () => {
    for (const input of [hub, lab]) {
      const d = forgeDecision(input, { trusted, mode: "gate" });
      assert.equal(d.merge, false);
      assert.deepEqual(d.codes, ["review-missing", "review-untrusted"]);
    }
  });
  await t.test("an adapter that passed the forge's claim through as trust is refused, not obeyed", () => {
    const leaky = { ...hub, reviews: hub.reviews.map((r) => ({ ...r, author_association: "OWNER" })) };
    assert.deepEqual(forgeDecision(leaky, { trusted, mode: "gate" }).codes, ["trust-from-source"]);
  });
  await t.test("review order and duplicate records don't change the normalized record", () => {
    const twice = { ...lab, reviews: [...lab.reviews, ...lab.reviews] };
    assert.deepEqual(normalizeEvidence(twice, { trusted }), normalizeEvidence(hub, { trusted: (l) => l === "drive-by" ? false : trusted(l) }));
  });
});
