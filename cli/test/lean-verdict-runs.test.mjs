// Tests for scripts/lean/verdict-runs.mjs (#3011 slice 4): review verdict recording grouped by explicit run start on
// the two release days. Inline synthetic fixtures only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { verdictRuns } from "../../scripts/lean/verdict-runs.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/verdict-runs.mjs", import.meta.url));
const COUNTER = fileURLToPath(new URL("../../scripts/lean/usage.mjs", import.meta.url));
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });

// A recorded verdict, a missing verdict, and a body-file review whose content the log doesn't hold.
const SHA = "0123456789abcdef0123456789abcdef01234567";
const RECORDED = bash(`gh api repos/acme/secret-app/issues/41/comments -f body='review: approve @ ${SHA}'`);
const MISSING = bash("gh api repos/acme/secret-app/issues/41/comments -f body='review looks fine to me'");
const BODY_FILE = bash("gh api repos/acme/secret-app/issues/41/comments -F body=@review.md");
const NO_REVIEW = bash("gh api -X POST repos/acme/secret-app/issues/41/labels -f 'labels[]=status:in-progress'");
const RELEASE = "2026-12-18T12:00:00Z";

const node = (script, ...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: safeEnv() });

/** Writes the logs and the input file; returns the input path. */
function example(dir, release, runs) {
  for (const r of runs) if (r.text !== undefined) put(dir, r.log, `${r.text}\n`);
  put(dir, "runs.json", JSON.stringify({ release, runs: runs.map(({ start, log }) => ({ start, log })) }));
  return join(dir, "runs.json");
}

/** The review-verdict-present row of `usage.mjs --stdout` over one folder. */
function existingRow(dir, skills) {
  const out = node(COUNTER, "--stdout", "--skills", skills, dir);
  assert.equal(out.status, 0, out.stderr);
  const m = /^\| review-verdict-present \| (\d+) \| (\d+) \| (\d+) \|$/m.exec(out.stdout);
  assert.ok(m, "usage.mjs printed the review-verdict-present row");
  return { held: Number(m[1]), broke: Number(m[2]), unknown: Number(m[3]) };
}

const RUNS = [
  { start: "2026-12-17T12:00:00Z", log: "a.jsonl", text: RECORDED },    // first instant of the day before
  { start: "2026-12-18T12:00:00Z", log: "b.jsonl", text: MISSING },     // the release instant itself: after
  { start: "2026-12-19T11:59:59Z", log: "c.jsonl", text: BODY_FILE },   // last second of the day after
  { start: "2026-12-19T12:00:00Z", log: "d.jsonl", text: RECORDED },    // release + 24h: outside both days
  { start: "2026-12-17T11:59:59Z", log: "e.jsonl", text: MISSING },     // before release - 24h: outside both days
];

test("AC-12191004-1: recorded, missing and body-file verdicts land in the right day with exact counts that match usage.mjs", () => {
  const dir = tmp("onrails-verdict-runs-");
  const input = example(dir, RELEASE, RUNS);
  const out = node(SCRIPT, "--json", input);
  assert.equal(out.status, 0, out.stderr);
  const result = JSON.parse(out.stdout);

  assert.equal(result.rule, "review-verdict-present");
  assert.equal(result.release, "2026-12-18T12:00:00.000Z");
  assert.deepEqual(result.before, {
    start: "2026-12-17T12:00:00.000Z", end: "2026-12-18T12:00:00.000Z",
    runs: [{ held: 1, broke: 0, unknown: 0 }],
    total: { held: 1, broke: 0, unknown: 0 },
    kinds: { held: 1, broke: 0, unknown: 0, "no-review": 0 },
  });
  assert.deepEqual(result.after, {
    start: "2026-12-18T12:00:00.000Z", end: "2026-12-19T12:00:00.000Z",
    runs: [{ held: 0, broke: 1, unknown: 0 }, { held: 0, broke: 0, unknown: 1 }],
    total: { held: 0, broke: 1, unknown: 1 },
    kinds: { held: 0, broke: 1, unknown: 1, "no-review": 0 },
  });
  assert.equal(result.outside, 2);
  assert.deepEqual(result.missing, []);
  assert.equal(result.comparison, "complete");
  assert.equal(Object.hasOwn(result, "approved"), false);

  // The existing measurement over the same logs, one folder per day, gives the same review-verdict-present row.
  const skills = join(dir, "skills");
  mkdirSync(skills); mkdirSync(join(dir, "before")); mkdirSync(join(dir, "after"));
  put(join(dir, "before"), "1.jsonl", `${RECORDED}\n`);
  put(join(dir, "after"), "1.jsonl", `${MISSING}\n`);
  put(join(dir, "after"), "2.jsonl", `${BODY_FILE}\n`);
  for (const day of ["before", "after"]) assert.deepEqual(result[day].total, existingRow(join(dir, day), skills), day);

  const text = node(SCRIPT, input);
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "Review verdict recording by run start around the release 2026-12-18T12:00:00.000Z (counts only; not approval or merge eligibility).",
    "before [2026-12-17T12:00:00.000Z, 2026-12-18T12:00:00.000Z): 1 runs (1 held, 0 broke, 0 unknown, 0 no-review); verdicts 1 held, 0 broke, 0 unknown",
    "after [2026-12-18T12:00:00.000Z, 2026-12-19T12:00:00.000Z): 2 runs (0 held, 1 broke, 1 unknown, 0 no-review); verdicts 0 held, 1 broke, 1 unknown",
    "outside both days: 2 runs",
    "comparison: complete",
    "",
  ].join("\n"));
  assert.doesNotMatch(text.stdout, /acme|secret-app|jsonl|gh api|review\.md|approve @/);
});

test("AC-12191004-2: an absent run start, an absent log, an empty day and an unknown-only day are missing evidence, never a pass", () => {
  const dir = tmp("onrails-verdict-runs-");
  const input = example(dir, RELEASE, [
    { start: "2026-12-18T13:00:00Z", log: "b.jsonl", text: RECORDED },
    { log: "a.jsonl", text: RECORDED },                                // no run start
    { start: "2026-12-17T13:00:00Z", log: "gone.jsonl" },              // log never written
  ]);
  const out = node(SCRIPT, "--json", input);
  assert.equal(out.status, 0, out.stderr);
  const result = JSON.parse(out.stdout);
  assert.deepEqual(result.missing, [
    "run 2: no run start (an ISO UTC time ending in Z), so it fits no day",
    "run 3: no readable run log, so its before verdicts are unmeasured",
    "before: no measured run starts in this day",
  ]);
  assert.equal(result.comparison, "incomplete");
  assert.deepEqual(result.before.total, { held: 0, broke: 0, unknown: 0 });
  assert.deepEqual(result.after.total, { held: 1, broke: 0, unknown: 0 });

  const text = node(SCRIPT, input);
  assert.match(text.stdout, /^missing evidence: run 2: no run start/m);
  assert.match(text.stdout, /^missing evidence: before: no measured run starts in this day$/m);
  assert.match(text.stdout, /^comparison: incomplete$/m);
  assert.doesNotMatch(text.stdout, /gone\.jsonl/);

  // A day whose runs hold only an unknown body-file review and a run without any review post: nothing decides it.
  const unknownOnly = verdictRuns({ release: RELEASE, runs: [
    { start: "2026-12-17T13:00:00Z", log: "x" },
    { start: "2026-12-17T14:00:00Z", log: "y" },
    { start: "2026-12-18T13:00:00Z", log: "z" },
  ] }, (p) => ({ x: BODY_FILE, y: NO_REVIEW, z: RECORDED })[p]);
  assert.deepEqual(unknownOnly.before.kinds, { held: 0, broke: 0, unknown: 1, "no-review": 1 });
  assert.deepEqual(unknownOnly.missing, ["before: no review post with a known verdict outcome (1 unknown), so recording is unmeasured"]);
  assert.equal(unknownOnly.comparison, "incomplete");

  // No release: the days can't be set, so it refuses rather than reporting.
  put(dir, "norelease.json", JSON.stringify({ runs: [{ start: RELEASE, log: "b.jsonl" }] }));
  const bare = node(SCRIPT, join(dir, "norelease.json"));
  assert.equal(bare.status, 2);
  assert.equal(bare.stdout, "");
  assert.match(bare.stderr, /^verdict-runs: release: missing/);

  // No runs list at all.
  assert.throws(() => verdictRuns({ release: RELEASE }, () => undefined), /runs: expected a list/);
});

test("bad arguments exit 2 with usage", () => {
  const out = node(SCRIPT);
  assert.equal(out.status, 2);
  assert.match(out.stderr, /^usage: verdict-runs\.mjs/);
});
