// Tests for scripts/lean/stable-batches.mjs (#3103 slice 1): the changes delivered by each promotion to stable.
// Synthetic, offline input only; it demonstrates the calculation, not a real measurement.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { stableBatches } from "../../scripts/lean/stable-batches.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/stable-batches.mjs", import.meta.url));
const ok = (at, revisions) => ({ at, status: "success", revisions });

// The named example: two successful promotions on one day share one merged revision.
const EXAMPLE = {
  kits: [{ name: "onrails", promotions: [
    ok("2026-12-10T09:00:00Z", ["rev-secret-a", "rev-secret-b"]),
    ok("2026-12-10T15:00:00Z", ["rev-secret-b", "rev-secret-c"]),
  ] }],
};

// The contrast: no overlap, a failed promotion whose revisions never count, a second day, and a second kit.
const CONTRAST = {
  kits: [
    { name: "onrails", promotions: [
      ok("2026-12-10T09:00:00Z", ["rev-secret-a", "rev-secret-b"]),
      { at: "2026-12-10T12:00:00Z", status: "failure", revisions: ["rev-secret-x"] },
      ok("2026-12-10T15:00:00Z", ["rev-secret-c"]),
      ok("2026-12-11T08:00:00Z", ["rev-secret-d"]),
    ] },
    { name: "kit-two", promotions: [ok("2026-12-10T10:00:00Z", ["rev-secret-a"])] },
  ],
};

test("AC-12-1: an overlapping merged revision counts once in the daily total while both promotion events show separately", () => {
  const r = stableBatches(EXAMPLE);
  assert.equal(r.measured, true);
  const [kit] = r.kits;
  assert.deepEqual(kit.days, [{ day: "2026-12-10", successfulPromotions: 2, failedPromotions: 0, changes: 3 }]);
  assert.deepEqual(kit.events, [
    { promotion: 1, day: "2026-12-10", status: "success", changes: 2, newChanges: 2 },
    { promotion: 2, day: "2026-12-10", status: "success", changes: 2, newChanges: 1 },
  ]);
  assert.equal(kit.changes, 3, "4 revision slots, 3 distinct changes");
  assert.deepEqual(r.totals, { kits: 1, promotions: 2, successfulPromotions: 2, failedPromotions: 0, changes: 3 });
});

test("AC-12-1: contrasting input without overlap gives exact totals; failed promotions deliver nothing; kits stay separate", () => {
  const r = stableBatches(CONTRAST);
  const [main, two] = r.kits;
  assert.deepEqual(main.days, [
    { day: "2026-12-10", successfulPromotions: 2, failedPromotions: 1, changes: 3 },
    { day: "2026-12-11", successfulPromotions: 1, failedPromotions: 0, changes: 1 },
  ]);
  assert.deepEqual(main.events.map((e) => [e.status, e.changes, e.newChanges]),
    [["success", 2, 2], ["failed", 0, 0], ["success", 1, 1], ["success", 1, 1]]);
  assert.deepEqual(main.promotions, { supplied: 4, successful: 3, failed: 1 });
  assert.equal(main.changes, 4);
  assert.equal(two.changes, 1, "the same identifier in another kit is that kit's own change");
  assert.deepEqual(r.totals, { kits: 2, promotions: 5, successfulPromotions: 4, failedPromotions: 1, changes: 5 });
});

test("AC-12-1: promotions are ordered by time, so supplied order does not change which promotion delivered a change first", () => {
  const reversed = { kits: [{ ...EXAMPLE.kits[0], promotions: [...EXAMPLE.kits[0].promotions].reverse() }] };
  assert.deepEqual(stableBatches(reversed).kits[0].events, stableBatches(EXAMPLE).kits[0].events);
});

test("AC-12-1: empty input, or only failed promotions, is unmeasured (null), never a zero-change success", () => {
  for (const input of [
    { kits: [] },
    { kits: [{ name: "onrails", promotions: [] }] },
    { kits: [{ name: "onrails", promotions: [{ at: "2026-12-10T09:00:00Z", status: "failure", revisions: [] }] }] },
  ]) {
    const r = stableBatches(input);
    assert.equal(r.measured, false);
    assert.equal(r.totals.changes, null);
    for (const kit of r.kits) assert.equal(kit.changes, null);
  }
  assert.throws(() => stableBatches({ kits: [{ name: "onrails", promotions: [ok("2026-12-10T09:00:00Z", [])] }] }),
    /revisions: a successful promotion must name at least one revision/);
});

test("AC-12-1: the CLI prints kit names and counts only, exits 1 when unmeasured and 2 on bad input", () => {
  const dir = tmp("onrails-lean-");
  put(dir, "in.json", JSON.stringify(EXAMPLE));
  put(dir, "contrast.json", JSON.stringify(CONTRAST));
  put(dir, "empty.json", JSON.stringify({ kits: [] }));
  put(dir, "bad.json", "{ not json");
  put(dir, "extra.json", JSON.stringify({ kits: [], repo: "x" }));
  put(dir, "name.json", JSON.stringify({ kits: [{ name: "/home/someone/project", promotions: [] }] }));
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

  const example = run(join(dir, "in.json"));
  assert.equal(example.status, 0, example.stderr);
  assert.equal(example.stdout, [
    "onrails 2026-12-10: 3 changes from 2 successful promotions (#1: 2 changes, 2 new; #2: 2 changes, 1 new)",
    "onrails total: 3 changes delivered by 2 successful promotions, 0 failed",
    "all kits: 3 changes delivered by 2 successful promotions across 1 kit, 0 failed",
    "",
  ].join("\n"));

  const contrast = run(join(dir, "contrast.json"));
  assert.equal(contrast.status, 0, contrast.stderr);
  assert.equal(contrast.stdout, [
    "onrails 2026-12-10: 3 changes from 2 successful promotions (#1: 2 changes, 2 new; #2: failed; #3: 1 change, 1 new)",
    "onrails 2026-12-11: 1 change from 1 successful promotion (#4: 1 change, 1 new)",
    "onrails total: 4 changes delivered by 3 successful promotions, 1 failed",
    "kit-two 2026-12-10: 1 change from 1 successful promotion (#1: 1 change, 1 new)",
    "kit-two total: 1 change delivered by 1 successful promotion, 0 failed",
    "all kits: 5 changes delivered by 4 successful promotions across 2 kits, 1 failed",
    "",
  ].join("\n"));

  const json = run("--json", join(dir, "in.json"));
  assert.equal(json.status, 0);
  assert.equal(JSON.parse(json.stdout).totals.changes, 3);
  for (const out of [example.stdout, contrast.stdout, json.stdout]) {
    assert.doesNotMatch(out, /rev-secret|T09:00|in\.json|contrast\.json/, "no revisions, timestamps or paths");
  }

  const empty = run(join(dir, "empty.json"));
  assert.equal(empty.status, 1);
  assert.match(empty.stdout, /^unmeasured: no successful promotion in 0 kits .*not zero/);

  const bad = run(join(dir, "bad.json"));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /not valid JSON/);
  const extra = run(join(dir, "extra.json"));
  assert.equal(extra.status, 2);
  assert.match(extra.stderr, /repo: not accepted/);
  const name = run(join(dir, "name.json"));
  assert.equal(name.status, 2);
  assert.match(name.stderr, /kits\[0\]\.name: must be a plain kit name/);
  assert.doesNotMatch(name.stderr, /someone/);
  assert.equal(run().status, 2);
  assert.equal(run(join(dir, "missing.json")).status, 2);
});
