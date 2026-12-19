// Tests for scripts/lean/stable-delay.mjs (#3103 slice 2): time from merge to first stable availability. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { stableDelay } from "../../scripts/lean/stable-delay.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/stable-delay.mjs", import.meta.url));
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
const merge = (revision, at) => ({ revision, at });
const promo = (at, revisions, status = "succeeded") => ({ at, status, revisions });

/** AC-12-2: rev-a reaches stable after 30 minutes and is promoted again later; rev-b is never promoted. */
const EXAMPLE = {
  kits: [{
    name: "onrails",
    merges: [merge("private-rev-a", "2026-12-10T10:00:00Z"), merge("private-rev-b", "2026-12-10T10:15:00Z")],
    promotions: [promo("2026-12-10T10:30:00Z", ["private-rev-a"]), promo("2026-12-10T12:00:00Z", ["private-rev-a"])],
  }],
};

/** Contrast: two kits, a failed promotion, a same-minute delivery, a revision not merged here, and a kit with nothing delivered. */
const CONTRAST = {
  kits: [
    {
      name: "onrails",
      merges: [merge("r1", "2026-12-11T08:00:00Z"), merge("r2", "2026-12-11T08:30:00Z"), merge("r3", "2026-12-11T09:00:00Z")],
      promotions: [
        promo("2026-12-11T08:45:00Z", ["r1", "r2"], "failed"),
        promo("2026-12-11T09:00:00Z", ["r3", "elsewhere"]),
        promo("2026-12-11T09:30:00Z", ["r1", "r3"]),
      ],
    },
    { name: "sprout-kit", merges: [merge("s1", "2026-12-11T07:00:00Z")], promotions: [] },
  ],
};

function file(name, value) {
  const dir = tmp("onrails-lean-stable-delay-");
  put(dir, name, JSON.stringify(value));
  return join(dir, name);
}

test("AC-12-2: the first delivery contributes 30 minutes and the unpromoted change is counted separately", () => {
  const path = file("example.json", EXAMPLE);
  const text = run(path);
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "kit onrails: delivered 1 of 2 merged changes, unpromoted 1",
    "  time to first stable: total 30 min, mean 30, median 30, min 30, max 30",
    "  promotions: 2 succeeded, 0 failed; repeat deliveries 1; promoted but not integrated here 0",
    "total (1 kits): delivered 1 of 2 merged changes, unpromoted 1",
    "  time to first stable: total 30 min, mean 30, median 30, min 30, max 30",
    "  promotions: 2 succeeded, 0 failed; repeat deliveries 1; promoted but not integrated here 0",
    "",
  ].join("\n"));
  assert.doesNotMatch(text.stdout, /private|T10:/);

  const json = run("--json", path);
  assert.equal(json.status, 0, json.stderr);
  const r = JSON.parse(json.stdout);
  assert.deepEqual(r.total, {
    kits: 1, merged: 2, delivered: 1, unpromoted: 1,
    delayMinutes: { total: 30, mean: 30, median: 30, min: 30, max: 30 },
    promotions: { succeeded: 2, failed: 0 }, repeatDeliveries: 1, notIntegratedHere: 0,
  });
  assert.doesNotMatch(json.stdout, /private|T10:/);
});

test("contrast: failed promotions deliver nothing, a kit with no delivery stays unmeasured, totals add up exactly", () => {
  const r = stableDelay(CONTRAST);
  const [main, sprout] = r.kits;
  // r3 at 0 minutes (promoted the minute it merged), r1 at 90 minutes (the failed 08:45 promotion does not count), r2 unpromoted.
  assert.deepEqual(main, {
    name: "onrails", merged: 3, delivered: 2, unpromoted: 1,
    delayMinutes: { total: 90, mean: 45, median: 45, min: 0, max: 90 },
    promotions: { succeeded: 2, failed: 1 }, repeatDeliveries: 1, notIntegratedHere: 1,
  });
  assert.deepEqual(sprout, {
    name: "sprout-kit", merged: 1, delivered: 0, unpromoted: 1, delayMinutes: null,
    promotions: { succeeded: 0, failed: 0 }, repeatDeliveries: 0, notIntegratedHere: 0,
  });
  assert.deepEqual(r.total, {
    kits: 2, merged: 4, delivered: 2, unpromoted: 2,
    delayMinutes: { total: 90, mean: 45, median: 45, min: 0, max: 90 },
    promotions: { succeeded: 2, failed: 1 }, repeatDeliveries: 1, notIntegratedHere: 1,
  });
  const text = run(file("contrast.json", CONTRAST));
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^kit sprout-kit: delivered 0 of 1 merged changes, unpromoted 1\n {2}time to first stable: unmeasured \(no delivered change\)$/m);
  assert.doesNotMatch(text.stdout, /elsewhere|r1|s1/);
});

test("empty input is refused, never reported as a measured zero", () => {
  for (const value of [{}, { kits: [] }]) {
    const res = run(file("empty.json", value));
    assert.equal(res.status, 2);
    assert.equal(res.stdout, "");
    assert.match(res.stderr, /^stable-delay: kits: /);
  }
});

test("inconsistent records and bad arguments exit 2 without echoing the input", () => {
  const twice = { kits: [{ name: "onrails", merges: [merge("private-x", "2026-12-10T10:00:00Z"), merge("private-x", "2026-12-10T11:00:00Z")], promotions: [] }] };
  const early = { kits: [{ name: "onrails", merges: [merge("private-x", "2026-12-10T10:00:00Z")], promotions: [promo("2026-12-10T09:00:00Z", ["private-x"])] }] };
  const local = { kits: [{ name: "onrails", merges: [merge("private-x", "2026-12-10 10:00 private")], promotions: [] }] };
  const dup = { kits: [EXAMPLE.kits[0], EXAMPLE.kits[0]] };
  const cases = [
    [twice, /merges\[1\]\.revision: merged twice/],
    [early, /promotions\[0\]: promoted a revision before it merged/],
    [local, /merges\[0\]\.at: expected an ISO UTC time/],
    [dup, /kits\[1\]\.name: supplied twice/],
  ];
  for (const [value, reason] of cases) {
    const res = run(file("bad.json", value));
    assert.equal(res.status, 2);
    assert.match(res.stderr, reason);
    assert.doesNotMatch(res.stderr, /private/);
  }
  assert.equal(run().status, 2);
  assert.match(run("--json").stderr, /^usage: stable-delay\.mjs/);
});
