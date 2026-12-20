import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3067 slice 4: references/cto-dispatch.md puts the diagnosis of a question that is still waiting (the ALARM line,
// revisions, a run that stopped) first and ends it with a stop line, so a sweeper handling a dispatch that did not
// start reads only that part. Setup and what a run posts read on. A shorter first read must not lose the launcher
// duty, any diagnostic branch, a setup requirement, or a destination the file named before.
const SOURCE = ".agents/skills/research/references/cto-dispatch.md";
const COPY = ".claude/skills/research/references/cto-dispatch.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain 0ba577c5), which a diagnosing reader had to read in full.
const BEFORE_BYTES = 1373;
const STOP = /^\*\*End of diagnosis\.\*\* Setup reads on\.$/m;

const text = read(SOURCE).replaceAll("\r\n", "\n");
const stop = text.match(STOP);
const cut = stop ? stop.index + stop[0].length : -1;
const first = text.slice(0, cut);
const rest = text.slice(cut);
const bytes = (s) => Buffer.byteLength(s, "utf8");

// The setup requirements: only the part after the stop line holds them.
const SETUP = [
  "**Set up once** in the personal profile: `[research] planner = [\"<command>\", \"<args>\"...]`, the strongest planning model's command, reading the brief on stdin.",
  "The library comes from `SKILL.md` step 0.",
  "Without either, a run comments that it stopped and releases its label.",
  "**It posts** only the report's `## Public recommendation` section, after the restricted-term, link and private-path checks",
  "only when its `Checked: <fact> @ <sha>` line names main's head; otherwise, that the answer is withheld or unverified.",
  "The report itself goes to the library as `cto-<issue>-<revision>`.",
];

test("AC-1913164-1: WHEN an unattended question is still waiting THEN the first read holds the diagnostic steps and the launcher duty, not the setup", () => {
  assert.equal(read(COPY).replaceAll("\r\n", "\n"), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "cto-dispatch.md has the end-of-diagnosis stop line");
  // The opening says where diagnosis stops and that setup reads on.
  assert.match(first, /Load this to set up CTO dispatch, diagnose a run or handle an `ALARM #<n>` line, never for a local topic lookup\./);
  assert.match(first, /Diagnosis comes first and needs no setup rerun; setting up reads on\./);
  // The launcher duty every reader keeps.
  assert.match(first, /`research` issues that carry a `Library checked:` line/);
  assert.match(first, /`scripts\/research-dispatch\.mjs sweep --repo <owner>\/<repo>`/);
  assert.match(first, /It is the only launcher: never start a run for such an issue another way, and never call its `run` yourself\./);
  // Every diagnostic branch.
  assert.match(first, /\*\*An `ALARM #<n>` line\*\* \(exit 1\): a question waited 30 minutes with no run\. Send one ℹ️ FYI through `ask` naming it, and keep sweeping\./);
  assert.match(first, /an edit to the question makes a new revision, and the next sweep answers it again\. A failed run waits for an edit\./);
  // A run that stopped points to the setup requirement as a check, never a rerun.
  assert.match(first, /\*\*A run commented that it stopped\?\*\* Check "Set up once" below\. Start no run\./);
  // No setup or posting rule before the stop line.
  for (const s of SETUP) assert.ok(!first.includes(s), `the diagnostic read has no "${s}"`);
  assert.doesNotMatch(first, /planner =|Public recommendation/);
  assert.ok(bytes(first) < BEFORE_BYTES * 0.75, `the diagnostic read (${bytes(first)} B) is under three quarters of ${BEFORE_BYTES} B`);
});

test("AC-1913164-1: WHEN setting up instead THEN the rest keeps every setup requirement and posting rule in order", () => {
  const order = SETUP.map((s) => {
    const i = rest.indexOf(s);
    assert.ok(i >= 0, `the rest still has "${s}"`);
    return i;
  });
  assert.deepEqual([...order].sort((a, b) => a - b), order, "setup first, then what a run posts");
  // The diagnostic branches appear once, before the stop line only.
  assert.doesNotMatch(rest, /ALARM|Once per revision|A run commented/);
});

test("AC-1913164-1: WHEN the file is reordered THEN every destination it named before survives and only router lines are added", () => {
  const destinations = [
    "`ALARM #<n>`", "`research`", "`Library checked:`", "#2391", "`coordinate`", "`scripts/research-dispatch.mjs sweep --repo <owner>/<repo>`",
    "`run`", "`[research] planner = [\"<command>\", \"<args>\"...]`", "`SKILL.md` step 0", "`## Public recommendation`",
    "`Checked: <fact> @ <sha>`", "`cto-<issue>-<revision>`", "`ask`",
  ];
  for (const d of destinations) assert.ok(text.includes(d), `cto-dispatch.md still names ${d}`);
  assert.match(text, /^# Unattended CTO questions: set up and diagnose dispatch$/m);
  assert.ok(bytes(text) - BEFORE_BYTES < 400, `only the router, stop and stopped-run lines are added (${bytes(text)} B)`);
});
