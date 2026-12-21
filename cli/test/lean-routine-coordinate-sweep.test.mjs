import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// #3664: a routine coordinator sweep reads less of timers.md, sweep-start.md and sweep-end.md, and the conditional case
// still reaches its complete procedure. The failure this catches: a shorter routine path that drops a step, or a
// conditional branch that can no longer find its steps.
const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const DIR = "skills/coordinate/references/";
const source = (f) => read(`.agents/${DIR}${f}`);
const bytes = (s) => Buffer.byteLength(s, "utf8");
/** The text up to and including `mark`, where a reader stops. */
const upTo = (text, mark) => {
  const i = text.indexOf(mark);
  assert.ok(i >= 0, `has ${mark}`);
  return text.slice(0, i + mark.length);
};

for (const f of ["timers.md", "sweep-start.md", "sweep-end.md"]) {
  test(`${f}: the .claude copy matches the source`, () => assert.equal(read(`.claude/${DIR}${f}`), source(f)));
}

// Slice 1. Before: a firing read timers.md down to "## Every other start" (lines 1-14 on aimain ea6f1bb8): 1,510 B.
const TIMERS_BEFORE = 1510;
const timers = source("timers.md");
const TIMER_STOP = "**A sweep timer firing stops here.** Read on only for a supervisor firing or when loop step 1 cancels the supervisor.\n";
const firing = upTo(timers, TIMER_STOP);
const restartPath = upTo(timers, "\n## Every other start\n");

test("AC-3664-1: an ordinary sweep timer firing finds its tag check, refresh and rearm rules before the stop line", () => {
  assert.match(firing, /Check the tag before any work\./);
  assert.match(firing, /run `T fired <tag> <kind>`, then the sweep\./);
  assert.match(firing, /Step 10 re-arms only if `fired` exited 0: that tag is the live timer\./);
  assert.match(firing, /It printed `stale-cancel <tag>`\? Cancel the repeating timer whose message has that tag, by its own id\./);
  assert.match(firing, /\*\*A long turn\*\*[^\n]*`T refresh` at least every 20 minutes/);
  assert.ok(!firing.includes("**The supervisor**"), "supervisor recovery is past the stop line");
  assert.ok(!firing.includes("T supervisor-armed"), "setup is past the stop line");
  assert.ok(bytes(firing) < TIMERS_BEFORE, `${bytes(firing)} B < ${TIMERS_BEFORE} B`);
});

test("AC-3664-1: a supervisor restart still reaches every recovery step", () => {
  const sup = restartPath.slice(firing.length);
  assert.match(sup, /- \*\*The supervisor\*\* \(the turn says \*"Supervisor <tag>: …"\*\): run `T supervise`\. `restart`: [^\n]*under "Every other start"\./);
  assert.match(sup, /- \*\*Loop step 1 cancels the supervisor\*\*[^\n]*`T supervisor-cancelled`/);
  const cold = timers.slice(restartPath.length);
  for (const step of ["`T should-arm`", "`T dead-id`", "`sweep-<UTC time>`", "`T armed <kind> <tag>+<tool's id> <minutes>`",
    "**Started by the supervisor below Full:**", "`sup-<UTC time>`", "`T supervisor-armed <kind> <tag>+<tool's id>`", "**To stop:**", "**Done when**"]) {
    assert.ok(cold.includes(step), `restart reaches ${step}`);
  }
});

// Slice 2. Before: a later sweep of the day read sweep-start.md down to the daily heading (lines 1-14): 3,594 B.
const START_BEFORE = 3594;
const start = source("sweep-start.md");
const DAILY = "\n## Daily: a newer onRails (step 1, on Full)\n";
const recurring = upTo(start, DAILY);
const daily = start.slice(recurring.length);

test("AC-3664-2: the daily condition comes before any recurring check or update detail", () => {
  const intro = start.split("\n")[2];
  assert.match(intro, /^Load at loop steps 0 and 1, every sweep\. Stop at "Daily: a newer onRails" below unless the level is Full and this is the day's first sweep/);
  assert.ok(start.indexOf(intro) < start.indexOf("0. **Merge what is ready"), "the condition is read first");
});

test("AC-3664-2: already checked today, the recurring checks keep their order, the hard stop and the level", () => {
  const order = ["0. **Merge what is ready", "worklog.mjs presence", "**Past a hard stop**", "merge nothing, start nothing, arm nothing",
    "**The supervisor below Full**", "\"Automation level\" in `docs/stack.md`", "**Can the next merge reach the test site?**", "🛑 blocker"];
  let at = -1;
  for (const s of order) {
    const i = recurring.indexOf(s);
    assert.ok(i > at, `recurring path keeps ${s}, in order`);
    at = i;
  }
  assert.ok(!recurring.includes("latest.mjs plan"), "update details are past the stop");
  assert.ok(bytes(recurring) < START_BEFORE, `${bytes(recurring)} B < ${START_BEFORE} B`);
});

test("AC-3664-2: update due, the daily section is whole and runs after the same hard stop and level checks", () => {
  for (const s of ["On Full, once a day", "latest.mjs plan --prs", "`feat/<n>-update-onrails`", "check-issue-readiness.mjs",
    "`wait`: open no update", "`suggest`", "Exit 2: a list can't be read, so open nothing."]) {
    assert.ok(daily.includes(s), `daily keeps ${s}`);
  }
  assert.ok(start.indexOf("**Past a hard stop**") < start.indexOf(DAILY), "the hard stop is read before the update");
});

// Slice 3. Before: an ordinary sweep read sweep-end.md down to the retro stop line (lines 1-25): 6,702 B.
const END_BEFORE = 6702;
const end = source("sweep-end.md");
const SKIP = "Only when `land` printed a records pull request number. Otherwise skip to \"Retro not due?\" below.\n";
const STOP = "**Retro not due?** Stop here: the rest of this file is only for a `due --since <time>` result.";
const ordinary = upTo(end, SKIP) + STOP;

test("AC-3664-3: an ordinary sweep keeps the due check, recording, reporting and rearm, and skips what is not due", () => {
  const order = ["**orphan check:**", "**stopgaps:**", "**ledger check:**", "**wait check:**", "**land the records**",
    "Nothing printed: every record is on main.", "`held: <n> records", "merge.mjs <records pr> --repo <owner>/<repo> --sha <sha>", "as \"Records pull request\", below the list",
    "**retro when due**", "retro-due.mjs sweep", "`not due (…)`: start none.", "**weekly report**", "notify.mjs --flush",
    "**The sweep timer**", "arm the next one", "`T cancelled` and `T supervisor-cancelled`", STOP];
  let at = -1;
  for (const s of order) {
    const i = ordinary.indexOf(s);
    assert.ok(i > at, `ordinary sweep keeps ${s}, in order`);
    at = i;
  }
  assert.ok(!ordinary.includes("land --verify <records pr>"), "the records pull request steps are skipped");
  assert.ok(!ordinary.includes("background sub-agent"), "the retro brief is skipped");
  assert.ok(bytes(ordinary) < END_BEFORE, `${bytes(ordinary)} B < ${END_BEFORE} B`);
});

test("AC-3664-3: a records pull request and a due retro each reach their complete procedure", () => {
  const rec = end.slice(end.indexOf("\n## Records pull request\n"), end.indexOf(STOP));
  for (const s of ["insights.mjs land --verify <records pr> --repo <owner>/<repo>` (decision 332-1)", "6.1.2", "omit `--record`",
    "insights.mjs line check pr=<n>", "the `merge.mjs` command on the land line above (#1962)", "skip steps 8 and 9",
    "Exit 1, or a red gate: close it", "Exit 2: try again next sweep."]) {
    assert.ok(rec.includes(s), `records section keeps ${s}`);
  }
  const due = end.slice(end.indexOf("\n## Retro due\n"));
  assert.match(due, /start one background sub-agent/);
  assert.match(due, /proof=pr:retro\/<date>-run/);
});
