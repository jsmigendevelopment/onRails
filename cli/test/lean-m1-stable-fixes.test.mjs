// Tests for scripts/lean/stable-fixes.mjs (#3103 slice 4): fix rounds for the merged PRs that actually reached stable.
// Synthetic, offline input only; it demonstrates the calculation, not a real measurement.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { compareWindows } from "../../scripts/lean/compare-windows.mjs";
import { stableFixes } from "../../scripts/lean/stable-fixes.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/stable-fixes.mjs", import.meta.url));
const WINDOWS = {
  before: { start: "2026-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z" },
  after: { start: "2026-12-02T00:00:00Z", end: "2026-12-03T00:00:00Z" },
};
const OBSERVED = { start: "2026-12-01T00:00:00Z", end: "2026-12-03T00:00:00Z" };
const merged = (number, at) => ({ kind: "merged", number, at });
const fix = (number, round, status = "completed") => ({ kind: "fix-round", number, round, status, at: "2026-12-01T06:00:00Z" });
const promo = (at, numbers, status = "succeeded") => ({ at, status, numbers });
const none = { merges: 0, fixRounds: 0, fixRoundsPerPr: null };

// The named example: PR 1 has two completed fixes and reaches stable 30 minutes after merging; PR 2 has three and
// is still waiting for a promotion.
const EXAMPLE = {
  windows: WINDOWS,
  repositories: [{ name: "secret-alpha", observed: OBSERVED, records: [
    merged(1, "2026-12-01T10:00:00Z"), fix(1, "r1"), fix(1, "r2"),
    merged(2, "2026-12-01T11:00:00Z"), fix(2, "r1"), fix(2, "r2"), fix(2, "r3"),
  ], promotions: [promo("2026-12-01T10:30:00Z", [1])] }],
};

test("AC-12-4: the delivered group shows two fix rounds per PR while integration keeps all five", () => {
  const r = stableFixes(EXAMPLE);
  assert.equal(r.status, "measured");
  assert.deepEqual(r.before.integration, { merges: 2, fixRounds: 5, fixRoundsPerPr: 2.5 });
  assert.deepEqual(r.before.delivered, { merges: 1, fixRounds: 2, fixRoundsPerPr: 2 });
  assert.deepEqual(r.before.pending, { merges: 1, fixRounds: 3, fixRoundsPerPr: 3 });
  assert.deepEqual(r.before.unmeasured, none);
  assert.deepEqual(r.after, { integration: none, delivered: none, pending: none, unmeasured: none });
  assert.deepEqual(r.promotions, { succeeded: 1, failed: 0 });
  // Integration is compare-windows.mjs's own day report, unchanged.
  const day = compareWindows(EXAMPLE).before;
  assert.equal(r.before.integration.merges, day.merges);
  assert.equal(r.before.integration.fixRounds, day.fixRounds);
  assert.equal(r.reconciles, true);
});

test("AC-12-4 contrast: failed and earlier promotions deliver nothing; unobserved promotions stay unmeasured", () => {
  const r = stableFixes({
    windows: WINDOWS,
    repositories: [
      { name: "secret-alpha", observed: OBSERVED, records: [
        // PR 3: listed by a promotion BEFORE it merged and by a failed one after: still pending.
        merged(3, "2026-12-02T09:00:00Z"), fix(3, "r1"),
        // PR 4: a replayed and a pending round count for nothing; one completed round; delivered by a later success.
        merged(4, "2026-12-02T10:00:00Z"), fix(4, "r1"), { ...fix(4, "r2"), replayed: true }, fix(4, "r3", "pending"),
        // PR 5: delivered, no fix rounds.
        merged(5, "2026-12-02T11:00:00Z"),
      ], promotions: [
        promo("2026-12-02T08:00:00Z", [3]),
        promo("2026-12-02T12:00:00Z", [3, 4, 5], "failed"),
        promo("2026-12-02T13:00:00Z", [4, 5]),
      ] },
      // No promotions field: four rounds of evidence, delivery unobserved, never counted as pending.
      { name: "secret-beta", observed: OBSERVED, records: [merged(1, "2026-12-02T09:00:00Z"), fix(1, "a"), fix(1, "b"), fix(1, "c"), fix(1, "d")] },
    ],
  });
  assert.equal(r.status, "measured");
  assert.deepEqual(r.after.integration, { merges: 4, fixRounds: 6, fixRoundsPerPr: 1.5 });
  assert.deepEqual(r.after.delivered, { merges: 2, fixRounds: 1, fixRoundsPerPr: 0.5 });
  assert.deepEqual(r.after.pending, { merges: 1, fixRounds: 1, fixRoundsPerPr: 1 });
  assert.deepEqual(r.after.unmeasured, { merges: 1, fixRounds: 4, fixRoundsPerPr: 4 });
  assert.deepEqual(r.before.integration, none);
  assert.deepEqual(r.promotions, { succeeded: 2, failed: 1 });
  assert.equal(r.reconciles, true);
});

test("AC-12-4: empty input and unobserved promotions are unmeasured, never a measured zero", () => {
  for (const repositories of [
    [],
    [{ name: "x", observed: OBSERVED, records: [], promotions: [] }],
    [{ name: "x", observed: OBSERVED, records: [merged(1, "2026-12-01T10:00:00Z"), fix(1, "r1")] }],
  ]) {
    const r = stableFixes({ windows: WINDOWS, repositories });
    assert.equal(r.status, "unmeasured");
    assert.equal(r.before.delivered.fixRoundsPerPr, null, "no delivered PR must not read as zero rounds per PR");
  }
});

test("AC-12-4: the CLI prints counts only, exits 1 when unmeasured and 2 on bad input", () => {
  const dir = tmp("onrails-lean-");
  put(dir, "in.json", JSON.stringify(EXAMPLE));
  put(dir, "empty.json", JSON.stringify({ windows: WINDOWS, repositories: [] }));
  put(dir, "bad.json", "{ not json");
  put(dir, "status.json", JSON.stringify({ ...EXAMPLE, repositories: [{ ...EXAMPLE.repositories[0], promotions: [{ at: "2026-12-01T10:30:00Z", status: "maybe", numbers: [1] }] }] }));
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
  const ok = run(join(dir, "in.json"));
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout, [
    "promotions to stable: 1 succeeded, 0 failed",
    "before: integration merged PRs 2, fix rounds 5 (2.5 per PR); delivered 1, fix rounds 2 (2 per PR); pending 1, fix rounds 3 (3 per PR); unmeasured 0, fix rounds 0 (no PRs)",
    "after: integration merged PRs 0, fix rounds 0 (no PRs); delivered 0, fix rounds 0 (no PRs); pending 0, fix rounds 0 (no PRs); unmeasured 0, fix rounds 0 (no PRs)",
    "integration totals reconcile with compare-windows.mjs",
    "",
  ].join("\n"));
  assert.doesNotMatch(ok.stdout, /secret-alpha|in\.json/);
  const json = run("--json", join(dir, "in.json"));
  assert.equal(json.status, 0);
  assert.deepEqual(JSON.parse(json.stdout).before.delivered, { merges: 1, fixRounds: 2, fixRoundsPerPr: 2 });
  assert.doesNotMatch(json.stdout, /secret-alpha/);
  const empty = run(join(dir, "empty.json"));
  assert.equal(empty.status, 1);
  assert.match(empty.stdout, /unmeasured: no merged PR/);
  const bad = run(join(dir, "bad.json"));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /not valid JSON/);
  const status = run(join(dir, "status.json"));
  assert.equal(status.status, 2);
  assert.match(status.stderr, /promotions\[0\]\.status: expected succeeded or failed/);
  assert.equal(run().status, 2);
});
