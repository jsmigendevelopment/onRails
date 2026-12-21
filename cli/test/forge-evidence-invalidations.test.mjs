// #3619 slice 1, AC-2: a stale head, a changed tested base, a revoked approval or missing required evidence is
// rejected the same way by both fixture adapters, including substituted records (an old pass beside a new failure).
import { test } from "node:test";
import assert from "node:assert/strict";
import { BASE, HEAD, OLD_BASE, OLD_HEAD, forgeDecision, scenario, trusted, viaBoth } from "./forge-evidence-fakes.mjs";

const both = (s, mode = "gate") => {
  const [[, hub], [, lab]] = viaBoth(s);
  const a = forgeDecision(hub, { trusted, mode });
  assert.deepEqual(forgeDecision(lab, { trusted, mode }), a, "both adapters reject it the same way");
  return a;
};
const build = (over) => ({ name: "npm run build", ok: "pass", at: HEAD, on: BASE, ...over });
const typecheck = (over) => ({ name: "npm run typecheck", ok: "pass", at: HEAD, on: BASE, ...over });

test("AC-2: WHEN fixtures contain a stale head, changed tested base, revoked approval or missing required evidence THEN both adapters reject the affected evidence consistently", async (t) => {
  await t.test("an approval given on an older head doesn't count", () => {
    const d = both(scenario({ reviews: [{ who: "maintainer", what: "approve", at: OLD_HEAD }] }));
    assert.equal(d.merge, false);
    assert.deepEqual(d.codes, ["review-missing", "review-stale-head"]);
  });
  await t.test("checks run on an older head don't count", () => {
    const d = both(scenario({ checks: [build({ at: OLD_HEAD }), typecheck({ at: OLD_HEAD })] }));
    assert.deepEqual(d.codes, ["evidence-missing", "evidence-stale-head"]);
  });
  await t.test("checks tested against an older base don't count", () => {
    const d = both(scenario({ checks: [build({ on: OLD_BASE }), typecheck({ on: OLD_BASE })] }));
    assert.deepEqual(d.codes, ["evidence-base-changed", "evidence-missing"]);
  });
  await t.test("an approval revoked afterwards no longer counts", () => {
    const d = both(scenario({ reviews: [{ who: "maintainer", what: "approve", at: HEAD }, { who: "maintainer", what: "revoked", at: HEAD }] }));
    assert.deepEqual(d.codes, ["review-missing", "review-revoked"]);
  });
  await t.test("a required step that never ran blocks in gate mode", () => {
    const d = both(scenario({ checks: [build()] }));
    assert.equal(d.merge, false);
    assert.ok(d.codes.includes("evidence-missing"), d.codes.join(", "));
    assert.match(d.reasons.join("\n"), /no typecheck command/);
  });
  await t.test("a skipped required step blocks in gate mode", () => {
    const d = both(scenario({ checks: [build(), typecheck({ ok: "skipped" })] }));
    assert.ok(d.codes.includes("evidence-failed"), d.codes.join(", "));
  });
});

test("AC-2: substituted records can't stand in for current ones", async (t) => {
  await t.test("an old-head pass beside a current failure still fails", () => {
    const d = both(scenario({ checks: [build({ at: OLD_HEAD }), typecheck({ at: OLD_HEAD }), build({ ok: "fail" }), typecheck()] }));
    assert.equal(d.merge, false);
    assert.deepEqual(d.codes, ["evidence-failed", "evidence-missing", "evidence-stale-head"]);
  });
  await t.test("an approval re-given after a revoke counts again, a revoke after a re-approval doesn't", () => {
    const again = both(scenario({ reviews: [{ who: "maintainer", what: "approve", at: HEAD }, { who: "maintainer", what: "revoked", at: HEAD }, { who: "maintainer", what: "approve", at: HEAD }] }));
    assert.equal(again.merge, true);
    const gone = both(scenario({ reviews: [{ who: "maintainer", what: "revoked", at: HEAD }, { who: "maintainer", what: "approve", at: HEAD }, { who: "maintainer", what: "revoked", at: HEAD }] }));
    assert.equal(gone.merge, false);
  });
  await t.test("an older head's approval can't fill in for a revoked current one", () => {
    const d = both(scenario({ reviews: [{ who: "maintainer", what: "approve", at: OLD_HEAD }, { who: "maintainer", what: "approve", at: HEAD }, { who: "maintainer", what: "revoked", at: HEAD }] }));
    assert.deepEqual(d.codes, ["review-missing", "review-revoked", "review-stale-head"]);
  });
  await t.test("the kit repo still needs its own build steps and changed-file list", () => {
    const [[, hub]] = viaBoth(scenario());
    const d = forgeDecision({ ...hub, repository: "jsmigendevelopment/onRails" }, { trusted, mode: "gate" });
    assert.equal(d.merge, false);
    assert.ok(d.codes.includes("evidence-failed"), d.codes.join(", "));
  });
});
