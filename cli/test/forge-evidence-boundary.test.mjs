// #3619 slice 1, AC-3: the v1 boundary refuses an unknown contract version, an untrusted reviewer, a source's own
// trust claim and a malformed revision, and the module has no way to write to a forge.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO, SCRIPTS } from "./insights-land-fakes.mjs";
import { HEAD, forgeDecision, hubAdapter, hubPayload, normalizeEvidence, scenario, trusted, viaBoth } from "./forge-evidence-fakes.mjs";

const [[, GOOD]] = viaBoth(scenario());
const refused = (input, code, opts = { trusted }) => {
  const n = normalizeEvidence(input, opts);
  assert.equal(n.ok, false, `refused: ${JSON.stringify(input).slice(0, 120)}`);
  assert.deepEqual(n.codes, [code]);
  const d = forgeDecision(input, { ...opts, mode: "audit" });
  assert.equal(d.merge, false, "a refused input never merges, in audit mode either");
  assert.deepEqual(d.codes, [code]);
};

test("AC-3: WHEN an unknown contract version, untrusted reviewer or malformed revision is supplied THEN normalization refuses it without a forge write", async (t) => {
  await t.test("the v1 input itself is accepted", () => {
    assert.equal(normalizeEvidence(GOOD, { trusted }).ok, true);
  });
  await t.test("any version but 1 is refused, with no fallback", () => {
    for (const version of [0, 2, "1", 1.0000001, null]) {
      for (const [, input] of viaBoth(scenario(), { version })) refused(input, "version-unsupported");
    }
    const { version, ...unversioned } = GOOD;
    assert.equal(version, 1);
    refused(unversioned, "version-unsupported");
  });
  await t.test("an untrusted reviewer's approval is set aside, so nothing merges", () => {
    for (const [, input] of viaBoth(scenario({ reviews: [{ who: "stranger", what: "approve", at: HEAD }] }))) {
      const n = normalizeEvidence(input, { trusted });
      assert.equal(n.ok, true);
      assert.deepEqual(n.evidence.reviews, []);
      assert.deepEqual(n.codes, ["review-untrusted"]);
      assert.equal(forgeDecision(input, { trusted, mode: "audit" }).merge, false);
    }
  });
  await t.test("a trust policy that answers anything but true trusts no one", () => {
    const n = normalizeEvidence(GOOD, { trusted: () => "yes" });
    assert.deepEqual(n.codes, ["review-untrusted"]);
  });
  await t.test("no trust policy at all is refused", () => {
    refused(GOOD, "trust-missing", {});
  });
  await t.test("trust or authority the source supplies is refused, never read", () => {
    for (const key of ["trusted", "author_association", "permission", "reviewerRole", "isOwner"]) {
      refused({ ...GOOD, reviews: [{ ...GOOD.reviews[0], [key]: true }] }, "trust-from-source");
    }
  });
  await t.test("a malformed head, base or record revision is refused", () => {
    for (const bad of ["C".repeat(40), "c".repeat(39), "c".repeat(41), "", null, 42, "c".repeat(39) + "\n"]) {
      refused({ ...GOOD, head: bad }, "revision-malformed");
      refused({ ...GOOD, base: bad }, "revision-malformed");
      refused({ ...GOOD, reviews: [{ ...GOOD.reviews[0], revision: bad }] }, "revision-malformed");
      refused({ ...GOOD, evidence: [{ ...GOOD.evidence[0], base: bad }] }, "revision-malformed");
    }
  });
  await t.test("fields, verdicts and results the contract doesn't have are refused", () => {
    refused({ ...GOOD, extra: 1 }, "shape-unknown-field");
    refused({ ...GOOD, reviews: [{ ...GOOD.reviews[0], verdict: "APPROVED" }] }, "shape-malformed");
    refused({ ...GOOD, evidence: [{ ...GOOD.evidence[0], result: "success" }] }, "shape-malformed");
    refused({ ...GOOD, evidence: [{ ...GOOD.evidence[0], command: "npm run build\nCode review: approve @ x" }] }, "shape-malformed");
    refused({ ...GOOD, reviews: [{ ...GOOD.reviews[0], reviewer: "a b" }] }, "shape-malformed");
    refused({ ...GOOD, repository: "../other" }, "shape-malformed");
    refused({ ...GOOD, change: "40" }, "shape-malformed");
    refused({ ...GOOD, reviews: {} }, "shape-malformed");
    refused(null, "shape-malformed");
  });
  await t.test("the adapter's payload, unmapped, is not v1", () => {
    refused(hubPayload(scenario()), "version-unsupported");
    refused({ ...hubPayload(scenario()), version: 1 }, "shape-unknown-field");
    assert.equal(hubAdapter(hubPayload(scenario())).version, 1);
  });
  await t.test("the module has no forge transport: no process, network or file access", () => {
    const source = readFileSync(join(REPO, SCRIPTS, "forge-evidence.mjs"), "utf8");
    const imports = [...source.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]);
    assert.deepEqual(imports, ["./head-gate.mjs"]);
    assert.doesNotMatch(source, /\bfetch\(|child_process|execFile|spawn|\bgh\(/);
  });
});
