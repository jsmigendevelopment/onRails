// Tests for scripts/lean/stable-reverts.mjs (#3103 slice 5): when a reverted integration reached stable, if ever.
// Synthetic, offline input only; it demonstrates the calculation, not a real measurement.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { stableDelay } from "../../scripts/lean/stable-delay.mjs";
import { stableReverts } from "../../scripts/lean/stable-reverts.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/stable-reverts.mjs", import.meta.url));
const merge = (revision, at) => ({ revision, at });
const promo = (at, revisions, status = "succeeded") => ({ at, status, revisions });

// The named example: two changes integrate; an explicit revert removes "b" before the next successful promotion,
// which still lists both (a stale list must not deliver a removed change).
const EXAMPLE = {
  kits: [{
    name: "onrails",
    merges: [merge("a", "2026-12-01T10:00:00Z"), merge("b", "2026-12-01T10:10:00Z")],
    reverts: [{ revision: "b", at: "2026-12-01T10:20:00Z" }],
    promotions: [promo("2026-12-01T10:30:00Z", ["a", "b"])],
  }],
};

test("AC-12-5: only the retained change reaches first delivery; integration counts both; the revert is reported separately", () => {
  const r = stableReverts(EXAMPLE);
  assert.equal(r.status, "measured");
  const [k] = r.kits;
  assert.equal(k.name, "onrails");
  assert.deepEqual(k.integration, { merged: 2, reverted: 1 });
  assert.equal(k.delivery.merged, 1);
  assert.equal(k.delivery.delivered, 1);
  assert.equal(k.delivery.unpromoted, 0);
  assert.deepEqual(k.delivery.delayMinutes, { total: 30, mean: 30, median: 30, min: 30, max: 30 });
  assert.equal(k.delivery.notIntegratedHere, 0, "the removed change is not reported as an outside revision");
  assert.deepEqual(k.reverts, { total: 1, beforeDelivery: 1, afterDelivery: 0, afterDeliveryMinutes: null });
  // The integration history is stable-delay.mjs's own report, unchanged: it still counts both as delivered.
  const history = stableDelay(EXAMPLE).kits[0];
  assert.equal(history.merged, 2);
  assert.equal(history.delivered, 2);
  assert.deepEqual(r.total.integration, { merged: 2, reverted: 1 });
  assert.equal(r.total.delivery.delivered, 1);
});

test("AC-12-5 contrast: a revert after delivery still reached the owner; unobserved reverts stay unmeasured", () => {
  const r = stableReverts({
    kits: [
      {
        name: "onrails",
        merges: [merge("a", "2026-12-02T09:00:00Z"), merge("b", "2026-12-02T09:00:00Z"), merge("c", "2026-12-02T09:00:00Z")],
        reverts: [
          // "a" reached stable at 09:45 (a failed promotion at 09:15 delivers nothing), then was reverted.
          { revision: "a", at: "2026-12-02T10:00:00Z" },
          // "b": reverted at the very minute of the promotion: not counted as delivered by it.
          { revision: "b", at: "2026-12-02T09:45:00Z" },
        ],
        promotions: [promo("2026-12-02T09:15:00Z", ["a", "b"], "failed"), promo("2026-12-02T09:45:00Z", ["a", "b"]), promo("2026-12-02T11:00:00Z", ["a"])],
      },
      // No reverts field: the reverts were not observed, so they are unmeasured, never a zero.
      { name: "sprout", merges: [merge("x", "2026-12-02T09:00:00Z")], promotions: [] },
    ],
  });
  assert.equal(r.status, "measured");
  const [k, s] = r.kits;
  assert.deepEqual(k.integration, { merged: 3, reverted: 2 });
  assert.equal(k.delivery.merged, 2);
  assert.equal(k.delivery.delivered, 1);
  assert.equal(k.delivery.unpromoted, 1);
  assert.deepEqual(k.delivery.delayMinutes, { total: 45, mean: 45, median: 45, min: 45, max: 45 });
  assert.equal(k.delivery.repeatDeliveries, 0, "a promotion after the revert does not deliver it again");
  assert.deepEqual(k.delivery.promotions, { succeeded: 2, failed: 1 });
  assert.deepEqual(k.reverts, { total: 2, beforeDelivery: 1, afterDelivery: 1, afterDeliveryMinutes: { total: 45, mean: 45, median: 45, min: 45, max: 45 } });
  assert.deepEqual(s.integration, { merged: 1, reverted: null });
  assert.equal(s.reverts, null);
  assert.equal(s.delivery.unpromoted, 1);
  assert.deepEqual(r.total.integration, { merged: 4, reverted: 2 });
  assert.deepEqual(r.total.reverts, { total: 2, beforeDelivery: 1, afterDelivery: 1, afterDeliveryMinutes: { total: 45, mean: 45, median: 45, min: 45, max: 45 } });
  assert.equal(r.total.delivery.merged, 3);
  assert.equal(r.total.delivery.delivered, 1);
});

test("AC-12-5: nothing delivered or nothing observed is unmeasured, never a measured zero", () => {
  for (const kits of [
    [{ name: "onrails", merges: [], reverts: [], promotions: [] }],
    [{ name: "onrails", merges: [merge("a", "2026-12-01T10:00:00Z")], reverts: [], promotions: [] }],
    [{ name: "onrails", merges: [merge("a", "2026-12-01T10:00:00Z")], promotions: [promo("2026-12-01T11:00:00Z", ["a"])] }],
    [{ name: "onrails", merges: [merge("a", "2026-12-01T10:00:00Z")], reverts: [{ revision: "a", at: "2026-12-01T10:05:00Z" }], promotions: [promo("2026-12-01T11:00:00Z", ["a"])] }],
  ]) {
    const r = stableReverts({ kits });
    assert.equal(r.status, "unmeasured", JSON.stringify(kits));
  }
});

test("AC-12-5: bad reverts are refused by field path", () => {
  const kit = (reverts) => ({ kits: [{ ...EXAMPLE.kits[0], reverts }] });
  assert.throws(() => stableReverts({ kits: [] }), /kits: no kits supplied/);
  assert.throws(() => stableReverts(kit({})), /kits\[0\]\.reverts: expected an array/);
  assert.throws(() => stableReverts(kit([{ revision: "z", at: "2026-12-01T10:20:00Z" }])), /reverts\[0\]\.revision: not merged in this kit/);
  assert.throws(() => stableReverts(kit([{ revision: "b", at: "2026-12-01T10:05:00Z" }])), /reverts\[0\]\.at: before the change merged/);
  assert.throws(() => stableReverts(kit([{ revision: "b", at: "2026-12-01T10:20:00Z" }, { revision: "b", at: "2026-12-01T10:25:00Z" }])), /reverts\[1\]\.revision: reverted twice/);
  assert.throws(() => stableReverts(kit([{ revision: "b", at: "noon" }])), /reverts\[0\]\.at: expected an ISO UTC time/);
});

test("AC-12-5: the CLI prints kit names and counts only, exits 1 when unmeasured and 2 on bad input", () => {
  const dir = tmp("onrails-lean-");
  put(dir, "in.json", JSON.stringify(EXAMPLE));
  put(dir, "none.json", JSON.stringify({ kits: [{ name: "onrails", merges: [], reverts: [], promotions: [] }] }));
  put(dir, "empty.json", JSON.stringify({ kits: [] }));
  put(dir, "bad.json", "{ not json");
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
  const ok = run(join(dir, "in.json"));
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout, [
    "kit onrails: integrated 2 changes, reverted 1",
    "  retained: delivered 1 of 1, unpromoted 0; time to first stable: total 30 min, mean 30, median 30, min 30, max 30",
    "  reverts: 1 removed before reaching stable, 0 after reaching stable",
    "total (1 kits): integrated 2 changes, reverted 1",
    "  retained: delivered 1 of 1, unpromoted 0; time to first stable: total 30 min, mean 30, median 30, min 30, max 30",
    "  reverts: 1 removed before reaching stable, 0 after reaching stable",
    "",
  ].join("\n"));
  assert.doesNotMatch(ok.stdout, /in\.json|"a"|"b"/);
  const json = run("--json", join(dir, "in.json"));
  assert.equal(json.status, 0);
  assert.deepEqual(JSON.parse(json.stdout).kits[0].reverts, { total: 1, beforeDelivery: 1, afterDelivery: 0, afterDeliveryMinutes: null });
  assert.doesNotMatch(json.stdout, /2026-12-01|"revisions"/);
  const none = run(join(dir, "none.json"));
  assert.equal(none.status, 1);
  assert.match(none.stdout, /unmeasured: no retained change reached stable/);
  const empty = run(join(dir, "empty.json"));
  assert.equal(empty.status, 2);
  assert.match(empty.stderr, /no kits supplied/);
  const bad = run(join(dir, "bad.json"));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /not valid JSON/);
  assert.equal(run().status, 2);
});
