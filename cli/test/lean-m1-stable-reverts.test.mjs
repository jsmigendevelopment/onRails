// Tests for scripts/lean/stable-reverts.mjs (#3103 slice 5): when a reverted integration reached the owner. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { stableReverts } from "../../scripts/lean/stable-reverts.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/stable-reverts.mjs", import.meta.url));
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
const merge = (revision, at) => ({ revision, at });
const revert = (revision, at) => ({ revision, at });
const promo = (at, revisions, status = "succeeded") => ({ at, status, revisions });
const NO_REVERTS = { total: 0, beforeDelivery: 0, afterDelivery: 0, reachedOwnerMinutes: null, notIntegratedHere: 0 };
const minutes = (n) => ({ total: n, mean: n, median: n, min: n, max: n });

/** AC-12-5: two changes integrate, an explicit revert removes rev-b, then the next successful promotion still lists both. */
const EXAMPLE = {
  kits: [{
    name: "onrails",
    merges: [merge("private-rev-a", "2026-12-10T10:00:00Z"), merge("private-rev-b", "2026-12-10T10:10:00Z")],
    reverts: [revert("private-rev-b", "2026-12-10T10:20:00Z")],
    promotions: [promo("2026-12-10T10:30:00Z", ["private-rev-a", "private-rev-b"])],
  }],
};

/** Contrast: a revert after delivery, a revert after only a failed promotion, a revert of a revision not merged here, a kit with none. */
const CONTRAST = {
  kits: [
    {
      name: "onrails",
      merges: [merge("c", "2026-12-11T08:00:00Z"), merge("d", "2026-12-11T08:10:00Z"), merge("e", "2026-12-11T08:20:00Z")],
      reverts: [revert("c", "2026-12-11T09:00:00Z"), revert("d", "2026-12-11T08:50:00Z"), revert("elsewhere", "2026-12-11T09:10:00Z")],
      promotions: [
        promo("2026-12-11T08:30:00Z", ["c", "d"], "failed"),
        promo("2026-12-11T08:40:00Z", ["c"]),
        promo("2026-12-11T09:30:00Z", ["c", "d", "e", "elsewhere"]),
      ],
    },
    { name: "sprout-kit", merges: [merge("s1", "2026-12-11T07:00:00Z")], promotions: [] },
  ],
};

function file(name, value) {
  const dir = tmp("onrails-lean-stable-reverts-");
  put(dir, name, JSON.stringify(value));
  return join(dir, name);
}

test("AC-12-5: only the retained change contributes to first delivery; history keeps both; the revert is reported separately", () => {
  const path = file("example.json", EXAMPLE);
  const text = run(path);
  assert.equal(text.status, 0, text.stderr);
  const block = (label) => [
    `${label}: integrated 2, retained 1; delivered 1 of 1 retained, unpromoted 0`,
    "  time to first stable: total 30 min, mean 30, median 30, min 30, max 30",
    "  reverts 1: before delivery 1, after delivery 0; reverted but not integrated here 0",
    "  reverted change reached the owner: unmeasured (no reverted change was delivered first)",
  ];
  assert.equal(text.stdout, [...block("kit onrails"), ...block("total (1 kits)"), "integration history reconciles with stable-delay.mjs", ""].join("\n"));
  assert.doesNotMatch(text.stdout, /private|T10:/);

  const json = run("--json", path);
  assert.equal(json.status, 0, json.stderr);
  const r = JSON.parse(json.stdout);
  assert.deepEqual(r.total, {
    kits: 1, integrated: 2, retained: 1, delivered: 1, unpromoted: 0, delayMinutes: minutes(30),
    reverts: { total: 1, beforeDelivery: 1, afterDelivery: 0, reachedOwnerMinutes: null, notIntegratedHere: 0 },
  });
  assert.equal(r.reconciles, true);
  assert.doesNotMatch(json.stdout, /private|T10:/);
});

test("AC-12-5 contrast: a change delivered before its revert reached the owner; failed promotions deliver nothing; totals are exact", () => {
  const r = stableReverts(CONTRAST);
  const [main, sprout] = r.kits;
  // e retained, first stable at 09:30 (70 min). c reached the owner at 08:40 (40 min), then reverted. d: only a failed
  // promotion before its revert, and the 09:30 promotion comes after it, so it never reached the owner.
  assert.deepEqual(main, {
    name: "onrails", integrated: 3, retained: 1, delivered: 1, unpromoted: 0, delayMinutes: minutes(70),
    reverts: { total: 2, beforeDelivery: 1, afterDelivery: 1, reachedOwnerMinutes: minutes(40), notIntegratedHere: 1 },
  });
  assert.deepEqual(sprout, { name: "sprout-kit", integrated: 1, retained: 1, delivered: 0, unpromoted: 1, delayMinutes: null, reverts: NO_REVERTS });
  assert.deepEqual(r.total, {
    kits: 2, integrated: 4, retained: 2, delivered: 1, unpromoted: 1, delayMinutes: minutes(70),
    reverts: { total: 2, beforeDelivery: 1, afterDelivery: 1, reachedOwnerMinutes: minutes(40), notIntegratedHere: 1 },
  });
  assert.equal(r.reconciles, true);
  const text = run(file("contrast.json", CONTRAST));
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^kit sprout-kit: integrated 1, retained 1; delivered 0 of 1 retained, unpromoted 1\n {2}time to first stable: unmeasured/m);
  assert.doesNotMatch(text.stdout, /elsewhere|s1\b/);
});

test("empty input is refused, never reported as a measured zero", () => {
  for (const value of [{}, { kits: [] }]) {
    const res = run(file("empty.json", value));
    assert.equal(res.status, 2);
    assert.equal(res.stdout, "");
    assert.match(res.stderr, /^stable-reverts: kits: /);
  }
});

test("inconsistent reverts and bad arguments exit 2 without echoing the input", () => {
  const kit = EXAMPLE.kits[0];
  const cases = [
    [{ kits: [{ ...kit, reverts: [revert("private-rev-b", "2026-12-10T10:20:00Z"), revert("private-rev-b", "2026-12-10T10:25:00Z")] }] }, /reverts\[1\]\.revision: reverted twice/],
    [{ kits: [{ ...kit, reverts: [revert("private-rev-b", "2026-12-10T09:00:00Z")] }] }, /reverts: reverted a revision before it merged/],
    [{ kits: [{ ...kit, reverts: [revert("private-rev-b", "private-time")] }] }, /reverts\[0\]\.at: expected an ISO UTC time/],
    [{ kits: [{ ...kit, reverts: "private" }] }, /kits\[0\]\.reverts: expected an array/],
    [{ kits: [{ ...kit, promotions: [promo("2026-12-10T09:00:00Z", ["private-rev-a"])] }] }, /promoted a revision before it merged/],
  ];
  for (const [value, reason] of cases) {
    const res = run(file("bad.json", value));
    assert.equal(res.status, 2);
    assert.match(res.stderr, reason);
    assert.doesNotMatch(res.stderr, /private/);
  }
  assert.equal(run().status, 2);
  assert.match(run("--json").stderr, /^usage: stable-reverts\.mjs/);
});
