// Tests for scripts/lean/stable-window.mjs (#3103 slice 3): integration day versus delivery day. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { stableWindow } from "../../scripts/lean/stable-window.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/stable-window.mjs", import.meta.url));
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
const RELEASE = "2026-12-15T12:00:00Z";
const OBSERVED = { start: "2026-12-10T00:00:00Z", end: "2026-12-20T00:00:00Z" };
const merged = (number, at, extra = {}) => ({ kind: "merged", number, at, ...extra });
const promo = (at, numbers, status = "succeeded") => ({ at, status, numbers });

/** AC-12-3: PR 1 merges 5 minutes before the release and reaches stable 10 minutes after it. */
const EXAMPLE = {
  release: RELEASE,
  repositories: [{
    name: "private-repo", observed: OBSERVED,
    records: [merged(1, "2026-12-15T11:55:00Z")],
    promotions: [promo("2026-12-15T12:10:00Z", [1])],
  }],
};

/** Contrast: every kind once or more, a failed promotion, a promotion before the merge, a repeated and a replayed merge record. */
const CONTRAST = {
  release: RELEASE,
  repositories: [
    {
      name: "private-repo", observed: OBSERVED,
      records: [
        merged(10, "2026-12-15T09:00:00Z"), // same day, before
        merged(11, "2026-12-15T13:00:00Z"), // same day, after
        merged(12, "2026-12-15T10:00:00Z"), // pending: its only promotion failed
        merged(13, "2026-12-16T11:00:00Z"), // delivered after the after window ends
        merged(14, "2026-12-13T10:00:00Z"), // merged before the before window, delivered at the release instant
        merged(15, "2026-12-12T10:00:00Z"), // touches neither day
        merged(16, "2026-12-15T11:50:00Z"), merged(16, "2026-12-15T12:05:00Z"), // counted once, at its earliest merge
        merged(17, "2026-12-15T09:30:00Z", { replayed: true }), // counts for nothing
      ],
      promotions: [
        promo("2026-12-15T10:00:00Z", [10]),
        promo("2026-12-15T14:00:00Z", [11]),
        promo("2026-12-15T11:00:00Z", [12], "failed"),
        promo("2026-12-16T13:00:00Z", [13]),
        promo("2026-12-15T12:00:00Z", [14]),
        promo("2026-12-12T11:00:00Z", [15]),
        promo("2026-12-15T11:40:00Z", [16]), // before PR 16 merged: delivers nothing
        promo("2026-12-15T12:30:00Z", [16]),
      ],
    },
    { name: "other-repo", observed: OBSERVED, records: [merged(20, "2026-12-15T08:00:00Z")] }, // no promotions: unmeasured
  ],
};

function file(name, value) {
  const dir = tmp("onrails-lean-stable-window-");
  put(dir, name, JSON.stringify(value));
  return join(dir, name);
}

test("AC-12-3: one integration before the release and one delivery after it, from one PR", () => {
  const path = file("example.json", EXAMPLE);
  const text = run(path);
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "promotions to stable: 1 succeeded, 0 failed",
    "before: integrations 1, deliveries 0",
    "after: integrations 0, deliveries 1",
    "distinct PRs 1: same day 0, crossed release 1, delivered later 0, pending 0, unmeasured 0, merged earlier 0",
    "integrations reconcile with release-days.mjs",
    "",
  ].join("\n"));
  assert.doesNotMatch(text.stdout, /private|T1\d:/);

  const json = run("--json", path);
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), {
    status: "measured",
    promotions: { succeeded: 1, failed: 0 },
    before: { integrations: 1, deliveries: 0 },
    after: { integrations: 0, deliveries: 1 },
    prs: { distinct: 1, sameDay: 0, crossedRelease: 1, deliveredLater: 0, pending: 0, unmeasured: 0, mergedEarlier: 0 },
    reconciles: true,
  });
});

test("AC-12-3 contrast: each PR is one kind, failed and early promotions deliver nothing, totals are exact", () => {
  assert.deepEqual(stableWindow(CONTRAST), {
    status: "measured",
    promotions: { succeeded: 7, failed: 1 },
    before: { integrations: 4, deliveries: 1 }, // 10, 12, 16, 20 merged; 10 delivered
    after: { integrations: 2, deliveries: 3 }, // 11, 13 merged; 11, 14, 16 delivered
    prs: { distinct: 7, sameDay: 2, crossedRelease: 1, deliveredLater: 1, pending: 1, unmeasured: 1, mergedEarlier: 1 },
    reconciles: true,
  });
  const text = run(file("contrast.json", CONTRAST));
  assert.equal(text.status, 0, text.stderr);
  assert.doesNotMatch(text.stdout, /private|other-repo/);
});

test("empty or unobserved input is unmeasured (exit 1), never a measured zero", () => {
  const none = { release: RELEASE, repositories: [] };
  const unobserved = { release: RELEASE, repositories: [CONTRAST.repositories[1]] };
  for (const value of [none, unobserved]) {
    const res = run(file("empty.json", value));
    assert.equal(res.status, 1, res.stderr);
    assert.match(res.stdout, /^unmeasured: no PR from a repository with observed promotions/m);
  }
  assert.equal(stableWindow(none).prs.distinct, 0);
  assert.equal(stableWindow(unobserved).prs.unmeasured, 1);
});

test("bad input and arguments exit 2 naming the field, never the values", () => {
  const repo = EXAMPLE.repositories[0];
  const cases = [
    [{ repositories: [repo] }, /^stable-window: release: expected an ISO UTC time/],
    [{ ...EXAMPLE, windows: {} }, /^stable-window: windows: not accepted/],
    [{ release: RELEASE, repositories: [{ ...repo, promotions: [promo("2026-12-15T12:10:00Z", [1], "private-done")] }] }, /promotions\[0\]\.status/],
    [{ release: RELEASE, repositories: [{ ...repo, promotions: [promo("private-time", [1])] }] }, /promotions\[0\]\.at/],
    [{ release: RELEASE, repositories: [repo, repo] }, /repositories\[1\]\.name: repeats/],
  ];
  for (const [value, reason] of cases) {
    const res = run(file("bad.json", value));
    assert.equal(res.status, 2);
    assert.equal(res.stdout, "");
    assert.match(res.stderr, reason);
    assert.doesNotMatch(res.stderr, /private/);
  }
  assert.equal(run().status, 2);
  assert.match(run("--json").stderr, /^usage: stable-window\.mjs/);
});
