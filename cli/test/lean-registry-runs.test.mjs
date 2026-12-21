// Tests for scripts/lean/registry-runs.mjs (#3011 slice 2): registered background starts grouped by explicit run
// start on the two release days. Inline synthetic fixtures only; the log lines are text and are never run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { registryRuns } from "../../scripts/lean/registry-runs.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/registry-runs.mjs", import.meta.url));
const COUNTER = fileURLToPath(new URL("../../scripts/lean/usage.mjs", import.meta.url));
const bash = (command, background = false) => JSON.stringify({ type: "assistant", message: { content: [
  { type: "tool_use", name: "Bash", input: background ? { command, run_in_background: true } : { command } },
] } });

// A registered start, an unregistered start and a foreground read, as plain loop-log lines.
const REGISTERED = "$ node .agents/skills/ask/scripts/procs.mjs start --why dev --until done --for 30 -- npm run dev";
const UNREGISTERED = "$ npm run dev &";
const FOREGROUND = "$ cat docs/state.md";
const RELEASE = "2026-12-18T12:00:00Z";

const node = (script, ...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: safeEnv() });

/** Writes the logs and the input file; returns the input path. */
function example(dir, release, runs) {
  for (const r of runs) if (r.text !== undefined) put(dir, r.log, `${r.text}\n`);
  put(dir, "runs.json", JSON.stringify({ release, runs: runs.map(({ start, log }) => ({ start, log })) }));
  return join(dir, "runs.json");
}

/** The background-via-registry row of `usage.mjs --stdout` over one folder. */
function existingRow(dir, skills) {
  const out = node(COUNTER, "--stdout", "--skills", skills, dir);
  assert.equal(out.status, 0, out.stderr);
  const m = /^\| background-via-registry \| (\d+) \| (\d+) \| (\d+) \|$/m.exec(out.stdout);
  assert.ok(m, "usage.mjs printed the background-via-registry row");
  return { held: Number(m[1]), broke: Number(m[2]), unknown: Number(m[3]) };
}

const RUNS = [
  { start: "2026-12-18T11:59:59Z", log: "a.log", text: REGISTERED },     // one second before release: before
  { start: "2026-12-18T12:00:00Z", log: "b.log", text: UNREGISTERED },   // the release instant itself: after
  { start: "2026-12-18T12:00:01Z", log: "c.log", text: FOREGROUND },     // one second after: after, no start
  { start: "2026-12-19T12:00:00Z", log: "d.log", text: UNREGISTERED },   // release + 24h: outside both days
  { start: "2026-12-17T11:59:59Z", log: "e.log", text: REGISTERED },     // before release - 24h: outside both days
];

test("AC-12191002-1: a registered start, an unregistered start and a run without a start land in the right day with exact counts that match usage.mjs", () => {
  const dir = tmp("onrails-registry-runs-");
  const input = example(dir, RELEASE, RUNS);
  const out = node(SCRIPT, "--json", input);
  assert.equal(out.status, 0, out.stderr);
  const result = JSON.parse(out.stdout);

  assert.equal(result.rule, "background-via-registry");
  assert.equal(result.release, "2026-12-18T12:00:00.000Z");
  assert.deepEqual(result.before, {
    start: "2026-12-17T12:00:00.000Z", end: "2026-12-18T12:00:00.000Z",
    runs: [{ held: 1, broke: 0, unknown: 0 }],
    total: { held: 1, broke: 0, unknown: 0 },
    observed: 1,
    kinds: { held: 1, broke: 0, "no-start": 0 },
  });
  assert.deepEqual(result.after, {
    start: "2026-12-18T12:00:00.000Z", end: "2026-12-19T12:00:00.000Z",
    runs: [{ held: 0, broke: 1, unknown: 0 }, { held: 0, broke: 0, unknown: 0 }],
    total: { held: 0, broke: 1, unknown: 0 },
    observed: 1,
    kinds: { held: 0, broke: 1, "no-start": 1 },
  });
  assert.equal(result.outside, 2);
  assert.deepEqual(result.missing, []);
  assert.equal(result.comparison, "complete");

  // The existing measurement over the same logs, one folder per day, gives the same background-via-registry row.
  const skills = join(dir, "skills");
  mkdirSync(skills); mkdirSync(join(dir, "before")); mkdirSync(join(dir, "after"));
  put(join(dir, "before"), "1.log", `${REGISTERED}\n`);
  put(join(dir, "after"), "1.log", `${UNREGISTERED}\n`);
  put(join(dir, "after"), "2.log", `${FOREGROUND}\n`);
  for (const day of ["before", "after"]) assert.deepEqual(result[day].total, existingRow(join(dir, day), skills), day);

  const text = node(SCRIPT, input);
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "Registered background starts by run start around the release 2026-12-18T12:00:00.000Z (counts only).",
    "before [2026-12-17T12:00:00.000Z, 2026-12-18T12:00:00.000Z): 1 runs (1 held, 0 broke, 0 no-start); starts 1 held, 0 broke of 1 observed, 0 unknown",
    "after [2026-12-18T12:00:00.000Z, 2026-12-19T12:00:00.000Z): 2 runs (0 held, 1 broke, 1 no-start); starts 0 held, 1 broke of 1 observed, 0 unknown",
    "outside both days: 2 runs",
    "comparison: complete",
    "",
  ].join("\n"));
  assert.doesNotMatch(text.stdout, /procs\.mjs|npm run|state\.md|\.log\b/);
});

test("transcript starts count as usage.mjs counts them: run_in_background breaks, a registered one holds", () => {
  const result = registryRuns({ release: RELEASE, runs: [
    { start: "2026-12-18T10:00:00Z", log: "x" },
    { start: "2026-12-18T13:00:00Z", log: "y" },
  ] }, (p) => ({
    x: `${bash("node .agents/skills/ask/scripts/procs.mjs start --why w --until u -- npm run dev")}\n`,
    y: `${bash("npm run dev", true)}\n${bash("nohup npm run dev")}\n`,
  })[p]);
  assert.deepEqual(result.before.total, { held: 1, broke: 0, unknown: 0 });
  assert.deepEqual(result.after.total, { held: 0, broke: 2, unknown: 0 });
  assert.equal(result.after.observed, 2);
  assert.equal(result.comparison, "complete");
});

test("AC-12191002-2: an absent run start, an absent log, an empty day and a day with no observed start are missing evidence, never a pass", () => {
  const dir = tmp("onrails-registry-runs-");
  const input = example(dir, RELEASE, [
    { start: "2026-12-18T13:00:00Z", log: "b.log", text: REGISTERED },
    { log: "a.log", text: REGISTERED },                               // no run start
    { start: "2026-12-17T13:00:00Z", log: "gone.log" },               // log never written
  ]);
  const out = node(SCRIPT, "--json", input);
  assert.equal(out.status, 0, out.stderr);
  const result = JSON.parse(out.stdout);
  assert.deepEqual(result.missing, [
    "run 2: no run start (an ISO UTC time ending in Z), so it fits no day",
    "run 3: no readable run log, so its before background starts are unmeasured",
    "before: no measured run starts in this day",
  ]);
  assert.equal(result.comparison, "incomplete");
  assert.deepEqual(result.before.total, { held: 0, broke: 0, unknown: 0 });
  assert.equal(result.before.observed, 0);
  assert.deepEqual(result.after.total, { held: 1, broke: 0, unknown: 0 });

  const text = node(SCRIPT, input);
  assert.match(text.stdout, /^missing evidence: run 2: no run start/m);
  assert.match(text.stdout, /^missing evidence: before: no measured run starts in this day$/m);
  assert.match(text.stdout, /^comparison: incomplete$/m);
  assert.doesNotMatch(text.stdout, /gone\.log/);

  // A day whose runs hold only foreground commands: the denominator is zero, so nothing decides it.
  const foregroundOnly = registryRuns({ release: RELEASE, runs: [
    { start: "2026-12-17T13:00:00Z", log: "x" },
    { start: "2026-12-18T13:00:00Z", log: "z" },
  ] }, (p) => ({ x: FOREGROUND, z: UNREGISTERED })[p]);
  assert.deepEqual(foregroundOnly.before.kinds, { held: 0, broke: 0, "no-start": 1 });
  assert.equal(foregroundOnly.before.observed, 0);
  assert.deepEqual(foregroundOnly.missing, ["before: no observed background start (0 unknown), so registry use is unmeasured"]);
  assert.equal(foregroundOnly.comparison, "incomplete");

  // No release: the days can't be set, so it refuses rather than reporting.
  put(dir, "norelease.json", JSON.stringify({ runs: [{ start: RELEASE, log: "b.log" }] }));
  const bare = node(SCRIPT, join(dir, "norelease.json"));
  assert.equal(bare.status, 2);
  assert.equal(bare.stdout, "");
  assert.match(bare.stderr, /^registry-runs: release: missing/);

  // No runs list at all.
  assert.throws(() => registryRuns({ release: RELEASE }, () => undefined), /runs: expected a list/);
});

test("bad arguments exit 2 with usage", () => {
  const out = node(SCRIPT);
  assert.equal(out.status, 2);
  assert.match(out.stderr, /^usage: registry-runs\.mjs/);
});
