// Tests for scripts/lean/read-runs.mjs (#3011 slice 1): verified issue reads grouped by explicit run start on the two
// release days. Inline synthetic fixtures only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { readRuns } from "../../scripts/lean/read-runs.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/read-runs.mjs", import.meta.url));
const READER = fileURLToPath(new URL("../../scripts/lean/worker-reads.mjs", import.meta.url));
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });

// An issue read through trust, a direct read and a write-only run.
const TRUST = bash("node .agents/skills/ask/scripts/trust.mjs --issue 41");
const DIRECT = bash("gh issue view 41 -R acme/secret-app");
const WRITE_ONLY = bash("gh api -X POST repos/acme/secret-app/issues/41/labels -f 'labels[]=status:in-progress'");
const RELEASE = "2026-12-18T12:00:00Z";

const node = (script, ...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: safeEnv() });

/** Writes the logs and the input file; returns the input path. */
function example(dir, release, runs) {
  for (const r of runs) if (r.text !== undefined) put(dir, r.log, `${r.text}\n`);
  put(dir, "runs.json", JSON.stringify({ release, runs: runs.map(({ start, log }) => ({ start, log })) }));
  return join(dir, "runs.json");
}

const RUNS = [
  { start: "2026-12-17T12:00:00Z", log: "a.jsonl", text: TRUST },        // first instant of the day before
  { start: "2026-12-18T12:00:00Z", log: "b.jsonl", text: DIRECT },       // the release instant itself: after
  { start: "2026-12-19T11:59:59Z", log: "c.jsonl", text: WRITE_ONLY },   // last second of the day after
  { start: "2026-12-19T12:00:00Z", log: "d.jsonl", text: TRUST },        // release + 24h: outside both days
  { start: "2026-12-17T11:59:59Z", log: "e.jsonl", text: DIRECT },       // before release - 24h: outside both days
];

test("AC-12191001-1: trust read, direct read and write-only run land in the right day with exact counts that match worker-reads", () => {
  const dir = tmp("onrails-read-runs-");
  const input = example(dir, RELEASE, RUNS);
  const out = node(SCRIPT, "--json", input);
  assert.equal(out.status, 0, out.stderr);
  const result = JSON.parse(out.stdout);

  assert.equal(result.release, "2026-12-18T12:00:00.000Z");
  assert.deepEqual(result.before, {
    start: "2026-12-17T12:00:00.000Z", end: "2026-12-18T12:00:00.000Z",
    runs: [{ lookups: 1, verified: 1, unverified: 0 }],
    total: { lookups: 1, verified: 1, unverified: 0 },
    kinds: { verified: 1, unverified: 0, "no-lookup": 0 },
  });
  assert.deepEqual(result.after, {
    start: "2026-12-18T12:00:00.000Z", end: "2026-12-19T12:00:00.000Z",
    runs: [{ lookups: 1, verified: 0, unverified: 1 }, { lookups: 0, verified: 0, unverified: 0 }],
    total: { lookups: 1, verified: 0, unverified: 1 },
    kinds: { verified: 0, unverified: 1, "no-lookup": 1 },
  });
  assert.equal(result.outside, 2);
  assert.deepEqual(result.missing, []);
  assert.equal(result.comparison, "complete");

  // The existing measurement over the same logs, one folder per day, gives the same runs and totals.
  mkdirSync(join(dir, "before")); mkdirSync(join(dir, "after"));
  put(join(dir, "before"), "1.jsonl", `${TRUST}\n`);
  put(join(dir, "after"), "1.jsonl", `${DIRECT}\n`);
  put(join(dir, "after"), "2.jsonl", `${WRITE_ONLY}\n`);
  const existing = node(READER, "--json", "--before", join(dir, "before"), "--after", join(dir, "after"));
  assert.equal(existing.status, 0, existing.stderr);
  const reads = JSON.parse(existing.stdout);
  for (const day of ["before", "after"]) {
    assert.deepEqual(result[day].runs, reads[day].runs, day);
    assert.deepEqual(result[day].total, reads[day].total, day);
  }

  const text = node(SCRIPT, input);
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "Verified issue reads by run start around the release 2026-12-18T12:00:00.000Z (counts only).",
    "before [2026-12-17T12:00:00.000Z, 2026-12-18T12:00:00.000Z): 1 runs (1 verified, 0 unverified, 0 no-lookup); 0 unverified of 1 lookups",
    "after [2026-12-18T12:00:00.000Z, 2026-12-19T12:00:00.000Z): 2 runs (0 verified, 1 unverified, 1 no-lookup); 1 unverified of 1 lookups",
    "outside both days: 2 runs",
    "comparison: complete",
    "",
  ].join("\n"));
  assert.doesNotMatch(text.stdout, /acme|secret-app|jsonl|gh issue/);
});

test("AC-12191001-2: an absent run start, an absent log and an empty day are named as missing evidence, never a pass", () => {
  const dir = tmp("onrails-read-runs-");
  const input = example(dir, RELEASE, [
    { start: "2026-12-18T13:00:00Z", log: "b.jsonl", text: DIRECT },
    { log: "a.jsonl", text: TRUST },                                   // no run start
    { start: "2026-12-17T13:00:00Z", log: "gone.jsonl" },              // log never written
  ]);
  const out = node(SCRIPT, "--json", input);
  assert.equal(out.status, 0, out.stderr);
  const result = JSON.parse(out.stdout);
  assert.deepEqual(result.missing, [
    "run 2: no run start (an ISO UTC time ending in Z), so it fits no day",
    "run 3: no readable run log, so its before reads are unmeasured",
    "before: no measured run starts in this day",
  ]);
  assert.equal(result.comparison, "incomplete");
  assert.deepEqual(result.before.total, { lookups: 0, verified: 0, unverified: 0 });
  assert.deepEqual(result.after.total, { lookups: 1, verified: 0, unverified: 1 });

  const text = node(SCRIPT, input);
  assert.match(text.stdout, /^missing evidence: run 2: no run start/m);
  assert.match(text.stdout, /^missing evidence: before: no measured run starts in this day$/m);
  assert.match(text.stdout, /^comparison: incomplete$/m);
  assert.doesNotMatch(text.stdout, /gone\.jsonl/);

  // No release: the days can't be set, so it refuses rather than reporting.
  put(dir, "norelease.json", JSON.stringify({ runs: [{ start: RELEASE, log: "b.jsonl" }] }));
  const bare = node(SCRIPT, join(dir, "norelease.json"));
  assert.equal(bare.status, 2);
  assert.equal(bare.stdout, "");
  assert.match(bare.stderr, /^read-runs: release: missing/);

  // No runs list at all.
  assert.throws(() => readRuns({ release: RELEASE }, () => undefined), /runs: expected a list/);
});

test("bad arguments exit 2 with usage", () => {
  const out = node(SCRIPT);
  assert.equal(out.status, 2);
  assert.match(out.stderr, /^usage: read-runs\.mjs/);
});
