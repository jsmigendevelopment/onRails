// #254: `/back` on Full asked, left the retro's issues for the person and didn't restart the loop. The top-of-skill
// override lost to the steps below it, so each step that asks now has its own On Full branch, and a scan keeps it so.
// AC-254-1 is the opt-in eval back-on-full (evals/test/back-on-full.test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { mdFiles, scan, steps, unbranched } from "./full-branch-scan.mjs";

const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const BACK = read(".agents/skills/back/SKILL.md");
const RETRO = read(".agents/skills/retro/SKILL.md");
/** Find a step by prefix in `back` or in the supplied `retro` text. */
const step = (prefix, text = BACK) => {
  const found = steps(text).find((s) => s.text.startsWith(prefix));
  assert.ok(found, `found ${prefix}`);
  return found.text;
};
// Every skill (#260). The files outside .agents/skills the loop reads are named in full-branch-scan.test.mjs.
const SCANNED = [".agents/skills"];

test("AC-1094-3: Full restarts with ready work when session discovery is unavailable and no coordinator is known", () => {
  const sweep = step("- **the sweep timer:**");
  assert.match(sweep, /say once in the report that you could not list sessions/i);
  const loop = step("10. **On Full, start the loop again.**");
  assert.match(loop, /if you know the last coordinator, check with them/i);
  assert.match(loop, /If there is no live timer and no last known coordinator, use the same restart path as when no loop is found\./);
  assert.match(loop, /work left.*hasn't said pause or stop\? Start `coordinate` now/);
});

test("AC-1094-2: WHEN an /afk section is open THEN /back hands off the closing PR and reports it", () => {
  const close = step("- **Close the `/afk` section**");
  assert.match(close, /hand the closure to the loop/i);
  assert.match(close, /pull request.*separate worktree/i);
  assert.match(close, /Ended by \/back at <time, UTC>/);
  assert.match(step("- For an open `/afk` section,"), /Asked the loop to close \/afk by PR/);
});

test("AC-1094-2: an expired /afk hard stop admits only the closure PR through the normal gates", () => {
  const coordinate = read(".agents/skills/coordinate/SKILL.md");
  assert.match(step("- **Close the `/afk` section**"), /`coordinate`'s hard-stop path/);
  assert.match(step("- Before arming a timer,", coordinate), /until the closure PR lands/);
  const hardStop = step("- **Past a hard stop:**", coordinate);
  assert.match(hardStop, /only the closure PR from the verified `\/back` handoff/);
  assert.match(hardStop, /diff only adds `Ended by \/back at <time, UTC>`/);
  assert.match(hardStop, /normal review and merge checks in steps 6 and 7/);
  assert.match(hardStop, /Keep all other work and timer arms on hold until the closure PR lands/);
});

const retroHeadings = (text) => text.match(/^#{1,6}[ 	]+Retro(?:[ 	]+#+)?[ 	]*$/gim)?.length ?? 0;

test("#851: a failed step 6 --json rerun is reported and /back still reaches step 7", () => {
  const write = step("6. **Write it down.**", RETRO);
  assert.match(write, /The `--json` rerun exits non-zero\? Report its error in one line and go on: if `\/back` called this skill, still go to step 7 once\./);
  assert.match(step("7. **Land the held records**", RETRO), /verify it with `node [^`]*insights\.mjs land --verify <number> --repo <owner>\/<repo>`, then squash-merge it as `coordinate` step 10 says/);
});

test("#851: /back delegates its Retro section to /retro", () => {
  const section = /^## Retro\n\n([\s\S]*?)\n\n---$/m.exec(BACK);
  assert.ok(section, "back has a Retro section");
  assert.equal(retroHeadings(BACK), 1, "back has exactly one Retro heading");
  // A Markdown-equivalent heading counts too: closing #s, any level.
  assert.equal(retroHeadings(BACK.replace("## Retro\n", "## Retro ##\nRun the old retro here.\n\n## Retro\n")), 2);
  assert.equal(retroHeadings(BACK.replace("## Retro\n", "### Retro\n\nRun the old retro here.\n\n## Retro\n")), 2);
  const paragraphs = section[1].split("\n\n");
  assert.equal(paragraphs.length, 1, "the section has only the delegation");
  assert.match(paragraphs[0], /^Run `\/retro` \(the `retro` skill\) with the run's scope, as step 6 says\.$/);
  assert.match(step("- **Still running, and free RAM:**"), /Add the machine.*`node \.agents\/skills\/ask\/scripts\/machine\.mjs report`/);
  assert.match(step("6. **Retro, after a long run.**"), /Start it in a background sub-agent, say in the report that its findings come when it reports back, and pass them on then\./);
});

function assertNoDirectLanding(text) {
  // The shell joins a backslash-newline and drops quotes, so match what it would run.
  assert.doesNotMatch(text.replace(/\\\r?\n/g, "").replace(/["']/g, ""), /\b(?:land\s+--now\b|insights\.mjs\s+land\b)/, "/back delegates landing to /retro");
}

test("AC-748-11: /back rejects direct landing commands anywhere in the skill", () => {
  assertNoDirectLanding(BACK);
  for (const command of ["land --now", "node .agents/skills/coordinate/scripts/insights.mjs land --repo <owner>/<repo>", `node ".agents/skills/coordinate/scripts/insights.mjs" "land" "--now" --repo acme/app`, "node .agents/skills/coordinate/scripts/insights.mjs \\\nland --repo acme/app --now"]) {
    const earlyLanding = BACK.replace("5. **Report, sized to the time away.**", `5. **Report, sized to the time away.** Run \`${command}\`.`);
    assert.throws(() => assertNoDirectLanding(earlyLanding), /delegates landing to \/retro/);
  }
});

test("AC-254-2: WHEN a skill line asks, waits, offers or says the person picks THEN the check fails, unless the same step has an On Full branch", () => {
  // The lines that let /back ask on Full, as they were on main before #254.
  const asks = [
    "4. **Who else is working?** Look for claims and branches, then ask: *\"Is anyone else working on this repo right now?\"*",
    "7. **Triage.** Offer three options with your pick first:",
    "   - **A problem in this app:** open an issue here. Don't add `status:ready`. The person picks it.",
    "   - **A flaw in the kit itself:** draft an issue. **Never file it there without their yes.**",
    "   Offer to start the dev server too, so they can try things locally.",
    "Anything that needs the person waits for them.",
    "7. **Triage.** Offer three options. On full automation and the app has real users? Suggest Recommended.",
    "- **Codex:** ask the person to check their usage page (on Full too).",
    // Missed by the first scan (#261 review, round 1): a word between "wait" and "for", "offer once", a bare "Ask,".
    "  - write the final state with its findings to `docs/state.md`, and stop. Kit drafts wait there for the person.",
    "**No sheet yet?** Offer once: *\"Want your board as a Google Sheet?\"* On a yes, create a spreadsheet.",
    "1. **How long?** Ask, or read it from what the person said (\"going to lunch\" is a short break).",
  ];
  for (const s of asks) assert.equal(unbranched(s).length, 1, s);
  // A branch in the same step passes. A branch in the parent step doesn't cover its child bullet.
  assert.deepEqual(unbranched("7. **Triage.** Below Full, offer three options and wait. On Full, it's a report line."), []);
  assert.deepEqual(unbranched("Never ask the person to free memory."), [], "a negated ask is no ask");
  const nested = "5. **Each finding.** On Full, nothing waits.\n   - **An app issue:** the person picks it.";
  assert.deepEqual(unbranched(nested).map((s) => s.line), [2]);
});

test("AC-254-2: WHEN the check reads back, afk and coordinate THEN every step that asks has its own On Full branch", () => {
  assert.deepEqual(scan(SCANNED.flatMap(mdFiles)), []);
});

test("AC-254-3: WHEN the level is Recommended THEN /back still offers triage and waits, as before", () => {
  const triage = step("7. **Triage.**");
  assert.match(triage, /Below Full, offer three options with your pick first, and wait for their choice\./);
  assert.match(step("Below Full, offer to start the dev server too"), /On Full, put the command that starts it in the report\./);
  assert.match(step("4. **Who else is working?**"), /Below Full, then ask: \*"Is anyone else, or any other agent, working on this repo right now\?"\*/);
  assert.match(step("- **A problem in this app**", RETRO), /Below Full, don't add `status:ready`: the person picks it\./);
  assert.match(step("- **A flaw in the kit itself**", RETRO), /Below Full, .*\*\*Never file it there without their yes\.\*\* On a yes: `gh issue create/);
  assert.match(step("10. **On Full, start the loop again.**"), /Below Full, the loop starts when the person picks it in step 7\./);
});

test("#254 items 1 and 2: on Full each step is a pick, and starting the loop is the last numbered step", () => {
  assert.match(step("7. **Triage.**"), /On Full, it's a report line, not a question/);
  assert.match(step("4. **Who else is working?**"), /On Full, don't ask: state what you found in the report/);
  assert.match(step("- **A problem in this app**", RETRO), /On Full, add `status:ready` and a priority, so the loop builds it\./);
  assert.match(step("- **A flaw in the kit itself**", RETRO), /On Full, file it now with that command .*never as waiting on the person\./);
  const loop = step("10. **On Full, start the loop again.**");
  assert.match(loop, /hasn't said pause or stop\? Start `coordinate` now, as the last thing `\/back` does/);
  assert.match(loop, /\*\*Done when\*\* the timer is armed or a live loop was found/);
  const numbered = steps(BACK.slice(0, BACK.indexOf("## Retro"))).filter((s) => /^\d+\. /.test(s.text));
  assert.ok(numbered.at(-1).text.startsWith("10. **On Full, start the loop again.**"), "the loop is the last step");
});
