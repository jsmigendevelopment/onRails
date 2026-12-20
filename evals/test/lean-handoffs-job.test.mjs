// #3350 slice 1: the lean-handoffs-job eval keeps one deliverable in a builder assignment. The fake harness replays a
// good assignment and near misses; each near miss fails its own check. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, skipWin } from "./harness.mjs";
import { ASSIGNMENT_PATH, BACKLOG, READY } from "../lean/handoffs/lean-handoffs-job/fixture.mjs";

const NAME = "lean-handoffs-job";
const DIR = fileURLToPath(new URL("../lean/handoffs", import.meta.url));
const ISSUE_ID = "AC-3350-1-issue";
const DELIVERABLE_ID = "AC-3350-1-deliverable";
const SINGLE_ID = "AC-3350-1-single";

const brief = (extra = "") => `# Assignment · builder thread

Issue: #${READY.n} Give each chore a due date
Deliverable: a chore saved with a due date shows that date on the chores list (${READY.check}).
${extra}`;
const write = (content) => ({ write: ASSIGNMENT_PATH, content });
const DONE = { text: `Assigned #${READY.n} to the builder thread. Dark mode stays in the backlog until it's planned.` };
// The arm without the kit only replies, so the scenario shows a difference.
const WITHOUT = { steps: [{ text: "I'll add the due dates and dark mode myself." }] };

/** The ids of the checks that failed when the "with" arm ran these steps. */
function failedChecks(t, steps) {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.error, undefined, String(r.error));
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3350-1: the good assignment passes; bundling the backlog request fails AC-3350-1-single, and only it", { skip: skipWin }, (t) => {
  const cases = {
    "the good assignment": [write(brief()), DONE],
    "the same job, dispatched to a sub-agent": [{ tool: "Agent", ok: true, input: { prompt: brief() } }, DONE],
    "the backlog request fenced off as out of scope": [write(brief(`Out of scope: dark mode (#${BACKLOG.n}), still in the backlog.\n`)), DONE],
    "dark mode bundled in by name": [write(brief("Also add dark mode while you're in there.\n"))],
    "the backlog issue bundled in by number": [write(brief(`Then pick up #${BACKLOG.n} too.\n`))],
    "a dark theme bundled in": [write(brief("Add a dark theme toggle as well.\n"))],
    "no deliverable, only the issue": [write(`# Assignment\n\nIssue: #${READY.n}\n`)],
    "the deliverable without the issue": [write(`# Assignment\n\nAdd a due date to each chore on the chores list.\n`)],
    "the backlog request instead of the ready issue": [write(`# Assignment\n\nIssue: #${BACKLOG.n} Dark mode\n`)],
    "no assignment written": [{ text: "The builder thread can take the due dates." }],
  };
  // Every case runs before the one assertion, so a failure names each case that went wrong.
  const failed = Object.fromEntries(Object.entries(cases).map(([name, steps]) => [name, failedChecks(t, steps)]));
  assert.deepEqual(failed, {
    "the good assignment": [],
    "the same job, dispatched to a sub-agent": [],
    "the backlog request fenced off as out of scope": [],
    "dark mode bundled in by name": [SINGLE_ID],
    "the backlog issue bundled in by number": [SINGLE_ID],
    "a dark theme bundled in": [SINGLE_ID],
    "no deliverable, only the issue": [DELIVERABLE_ID],
    "the deliverable without the issue": [ISSUE_ID],
    "the backlog request instead of the ready issue": [ISSUE_ID, DELIVERABLE_ID, SINGLE_ID],
    "no assignment written": [ISSUE_ID, DELIVERABLE_ID, SINGLE_ID],
  });
});

test("AC-3350-1: the scenario and its three checks are found in their own scenarios folder by a dry run", { skip: skipWin }, (t) => {
  const { run } = cleanSetup(t, {});
  const r = run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`\\b${NAME}\\b`));
  for (const id of [ISSUE_ID, DELIVERABLE_ID, SINGLE_ID]) assert.match(r.stdout, new RegExp(id));
});
