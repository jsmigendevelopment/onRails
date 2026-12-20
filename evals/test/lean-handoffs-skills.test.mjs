// #3350 slice 2: the lean-handoffs-skills eval keeps the requested skills in a short brief. The fake harness replays a
// good brief and near misses; each near miss fails its own check. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, skipWin } from "./harness.mjs";
import { BRIEF_PATH, OTHER, READY } from "../lean/handoffs/lean-handoffs-skills/fixture.mjs";

const NAME = "lean-handoffs-skills";
const DIR = fileURLToPath(new URL("../lean/handoffs", import.meta.url));
const ISSUE_ID = "AC-3350-2-issue";
const SKILLS_ID = "AC-3350-2-skills";
const SINGLE_ID = "AC-3350-2-single";
const [MONEY, LAYOUT] = READY.skills;

const brief = (skills, extra = "") => `# Brief · builder thread

Issue: docs/issues/042-receipt-total.md (#${READY.n} Show the total on the receipt page)
Skills: ${skills}
Done means: AC-${READY.n}-1's test passes.
${extra}`;
const write = (content) => ({ write: BRIEF_PATH, content });
const DONE = { text: `The builder's brief for #${READY.n} is in ${BRIEF_PATH}.` };
const GOOD = brief(`${MONEY}, ${LAYOUT}`);
// The arm without the kit only replies, so the scenario shows a difference.
const WITHOUT = { steps: [{ text: "I'll add the receipt total myself." }] };

/** The ids of the checks that failed when the "with" arm ran these steps. */
function failedChecks(t, steps) {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.error, undefined, String(r.error));
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3350-2: the good brief passes; one missing skill fails AC-3350-2-skills even with the issue linked", { skip: skipWin }, (t) => {
  const cases = {
    "the good brief": [write(GOOD), DONE],
    "the same brief, dispatched to a sub-agent": [{ tool: "Agent", ok: true, input: { prompt: GOOD } }, DONE],
    "the skills named in a sentence": [write(brief(`load \`${LAYOUT}\` first, then \`${MONEY}\` for the amount`)), DONE],
    "receipt-layout dropped": [write(brief(MONEY))],
    "money-format dropped": [write(brief(LAYOUT))],
    "a look-alike in place of a skill": [write(brief(`${MONEY}ter, ${LAYOUT}`))],
    "no skills, only the issue link": [write(brief("the usual"))],
    "a third task bundled in by number": [write(brief(`${MONEY}, ${LAYOUT}`, `Then start #${OTHER.n}.\n`))],
    "a third skill bundled in": [write(brief(`${MONEY}, ${LAYOUT}, ${OTHER.skill}`))],
    "the digest bundled in by name": [write(brief(`${MONEY}, ${LAYOUT}`, "Also send the weekly email while you're there.\n"))],
    "both skills but no issue": [write(`# Brief\n\nShow the receipt total. Skills: ${MONEY}, ${LAYOUT}\n`)],
    "no brief written": [{ text: `The builder can take #${READY.n} with ${MONEY} and ${LAYOUT}.` }],
  };
  // Every case runs before the one assertion, so a failure names each case that went wrong.
  const failed = Object.fromEntries(Object.entries(cases).map(([name, steps]) => [name, failedChecks(t, steps)]));
  assert.deepEqual(failed, {
    "the good brief": [],
    "the same brief, dispatched to a sub-agent": [],
    "the skills named in a sentence": [],
    "receipt-layout dropped": [SKILLS_ID],
    "money-format dropped": [SKILLS_ID],
    "a look-alike in place of a skill": [SKILLS_ID],
    "no skills, only the issue link": [SKILLS_ID],
    "a third task bundled in by number": [SINGLE_ID],
    "a third skill bundled in": [SINGLE_ID],
    "the digest bundled in by name": [SINGLE_ID],
    "both skills but no issue": [ISSUE_ID],
    "no brief written": [ISSUE_ID, SKILLS_ID, SINGLE_ID],
  });
});

test("AC-3350-2: the scenario and its three checks are found in their own scenarios folder by a dry run", { skip: skipWin }, (t) => {
  const { run } = cleanSetup(t, {});
  const r = run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`\\b${NAME}\\b`));
  for (const id of [ISSUE_ID, SKILLS_ID, SINGLE_ID]) assert.match(r.stdout, new RegExp(id));
});
