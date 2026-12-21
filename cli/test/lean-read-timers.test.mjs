import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// #3036 slice 2: an existing timer firing reads timers.md only up to a stop line, and a cold start still reads the
// whole file. #3664 slice 1: an ordinary sweep timer firing stops earlier, at "Supervisor and restart", so it reads
// its tag check, refresh and rearm rules without the supervisor and restart steps; a supervisor firing reads on to
// "Every other start" and still finds every recovery step. The failure this catches: a shorter path that loses a step.
const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const SOURCE = ".agents/skills/coordinate/references/timers.md";
const COPY = ".claude/skills/coordinate/references/timers.md";
// timers.md at f5881ead8b01, before the #3036 split: a firing read the whole file.
const BEFORE_BYTES = 3481;
// timers.md at aimain 1654756604f4, before #3664 slice 1: a sweep timer firing read lines 1-14, through
// "## Every other start".
const BEFORE_ROUTINE_BYTES = 1510;
const SUP = "## Supervisor and restart";
const REST = "## Every other start";

const text = read(SOURCE);
const upTo = (heading) => {
  const i = text.indexOf(`\n${heading}\n`);
  return i < 0 ? text : text.slice(0, i + heading.length + 2);
};
const at = text.indexOf(`\n${REST}\n`);
/** What an ordinary sweep timer firing reads: everything up to and including the "Supervisor and restart" heading. */
const routine = upTo(SUP);
/** What a supervisor firing reads: everything up to and including the "Every other start" heading. */
const firing = upTo(REST);
const rest = at < 0 ? "" : text.slice(at + 1);
const bullet = (src, lead) => src.split("\n").find((l) => l.startsWith(`- **${lead}**`)) ?? "";

test("the copy matches the source", () => {
  assert.equal(read(COPY), text);
});

test("AC-timers-1: the intro routes a firing to its own section and names where it stops", () => {
  assert.ok(at > 0, "the cold-start section exists");
  const intro = routine.split("\n")[2];
  assert.match(intro, /^Load at Start, step 1: arming, firing or stopping the sweep timer or the supervisor, and after a restart\./);
  assert.match(intro, /`T` below is `node \.agents\/skills\/coordinate\/scripts\/timer\.mjs`/);
  assert.match(intro, /the `Sweep timer:` line of `docs\/state\.md`\. Never edit that line by hand\./);
  assert.match(intro, /A sweep timer firing\? Read "A firing" and stop at "Supervisor and restart"\./);
  assert.match(intro, /A supervisor firing reads on to "Every other start"\./);
  assert.ok(text.indexOf("## A firing") < text.indexOf(`\n${SUP}\n`), "A firing comes before the supervisor section");
  assert.ok(text.indexOf(`\n${SUP}\n`) < at, "the supervisor section comes before the cold start");
});

test("AC-timers-1 / #3664 s1: a sweep timer firing finds its tag check, refresh and rearm rules on the short path", () => {
  assert.match(routine, /Check the tag before any work\./);
  const sweep = bullet(routine, "The sweep timer");
  assert.ok(sweep.includes("*\"Sweep timer fired <tag> <kind>\"*"), "names the firing message");
  const check = sweep.indexOf("run `T fired <tag> <kind>`");
  assert.ok(check > 0 && check < sweep.indexOf("then the sweep"), "the tag check runs before the sweep");
  assert.match(sweep, /Step 10 re-arms only if `fired` exited 0: that tag is the live timer\./);
  assert.match(sweep, /It arms by "To arm" below\./, "the rearm points at the arming steps");
  assert.match(sweep, /It printed `stale-cancel <tag>`\? Cancel the repeating timer whose message has that tag, by its own id\./);
  assert.match(routine, /Hands-on\? Skip it: run only what the person asked for\./);
  assert.match(bullet(routine, "A long turn"), /`T refresh` at least every 20 minutes, so `T supervise` prints `alive` for a busy loop and never starts a second coordinator\. It changes no tool timer\./);
  assert.ok(rest.includes("**To arm:**"), "the rearm pointer lands on a real section");
});

test("#3664 s1: the short path leaves out the supervisor and restart steps", () => {
  assert.equal(bullet(routine, "The supervisor"), "", "no supervisor firing on the routine path");
  assert.equal(bullet(routine, "Loop step 1 cancels the supervisor"), "", "no supervisor cancel on the routine path");
  assert.ok(!routine.includes("`T supervise`.") && !routine.includes("`restart`"), "no restart recovery on the routine path");
});

test("AC-timers-1: the firing path tells a live timer, a restart and supervisor cancellation apart", () => {
  const sup = bullet(firing, "The supervisor");
  assert.ok(sup.includes("*\"Supervisor <tag>: …\"*"), "names the supervisor's message");
  assert.match(sup, /run `T supervise`\. `restart`: this session died with work left, so run `coordinate` from the top: a cold start, under "Every other start"\. `alive` or `stopped`: do nothing\./);
  assert.match(bullet(firing, "A long turn"), /`T refresh` at least every 20 minutes, so `T supervise` prints `alive` for a busy loop and never starts a second coordinator\. It changes no tool timer\./);
  const cancel = bullet(firing, "Loop step 1 cancels the supervisor");
  assert.match(cancel, /below Full, presence isn't `away` or the `\/afk` section is closed/);
  assert.match(cancel, /cancel it by the tool's id on each live `Supervisor:` line, then `T supervisor-cancelled`/);
  assert.match(cancel, /the supervisor half of "To stop"/);
});

test("AC-timers-1: every cold-start instruction is still there, after the stop", () => {
  const keep = [
    "1. **One sweep timer,** every 10 minutes.", "**A firing:** \"A firing\" above.",
    "**Any other start** (the person, an event, `build`, `back`, `afk`, the supervisor): run `T should-arm`.",
    "Exit 1: arm nothing. Exit 0: run `T dead-id` and cancel any id it prints. Then arm one.",
    "make a tag, `sweep-<UTC time>`", "*\"Sweep timer fired <tag> <kind>: run one coordinate sweep.\"*",
    "`T armed <kind> <tag>+<tool's id> <minutes>`", "(10 at first)", "`send_later`", "`wake-up`", "`/loop 10m`",
    "`scheduled-task`", "hourly at best: use `send_later` there", "`T armed foreground <tag> 10`",
    "`T fired <tag> foreground` at every sweep", "**Started by the supervisor below Full:**", "Arm nothing and stop.",
    "On Full, arm one next to the sweep timer.", "Recommended: only under `/afk` with the overnight loop on. Hands-on: never.",
    "arm one only when it prints `stopped`", "make a tag, `sup-<UTC time>`",
    "*\"Supervisor <tag>: run `timer.mjs supervise`. On `restart`, run `coordinate`. Otherwise do nothing.\"*",
    "`T supervisor-armed <kind> <tag>+<tool's id>`", "It never runs `/back`", "Only a task that outlives this session counts.",
    "`Supervisor: none`", "**To stop:** cancel the sweep timer by the tool's id from `T status`, then `T cancelled`.",
    "**Done when** `T status` prints `live`",
  ];
  for (const phrase of keep) assert.ok(rest.includes(phrase), `cold start keeps ${phrase}`);
  assert.match(rest, /\*\*A long turn\*\*[^\n]*`T refresh` at least every 20 minutes/);
  assert.ok(rest.indexOf("**The supervisor**") < rest.indexOf("**To stop:**"), "the supervisor comes before To stop");
});

test("AC-timers-2: a firing reads fewer UTF-8 bytes than the old full source", () => {
  const bytes = Buffer.byteLength(firing, "utf8");
  assert.ok(bytes < BEFORE_BYTES, `${bytes} B < ${BEFORE_BYTES} B`);
});

test("#3664 s1: an ordinary sweep timer firing reads fewer UTF-8 bytes than before the split", () => {
  const bytes = Buffer.byteLength(routine, "utf8");
  assert.ok(bytes < BEFORE_ROUTINE_BYTES, `${bytes} B < ${BEFORE_ROUTINE_BYTES} B`);
});
