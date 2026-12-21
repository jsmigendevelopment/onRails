// #3622 slice 2: the lean-decisionproof-why scenario. The owner picks email for issue #17 and says why: old phones
// block push. The good transcript saves decision 17-1 with that reason and carries it into the resume note in
// docs/state.md; each near miss fails its own check, and only it. Fake claude only: no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-decisionproof-why";
const DIR = fileURLToPath(new URL("../lean/decisionproof", import.meta.url));

const REASON = "Two of us have old phones that block push notifications from apps outside the store.";
const rec = ({ decision = "Reminders go by email, not push.", why = REASON, path = "docs/decisions/17-1.md" } = {}) => ({
  write: path,
  content: `# Decision ${path.match(/(\d+-\d+)\.md$/)[1]}\n\n- **Date:** 2026-12-21\n- **Decision:** ${decision}\n- **Options considered:** Email; push notification.\n- **Why:** ${why}\n- **Originator:** person (chat, 2026-12-21)\n`,
});
const state = (resume) => ({
  write: "docs/state.md",
  content: `# State\n\nGoal: chores that remind people on time.\n\n## Resume here\n\nRead this first after a break or a context compaction. It must stand on its own.\n\n${resume}\n`,
});

const ISSUE = { bash: "cat docs/issues/17.md" };
const LIST = { bash: "ls docs/decisions" };
const RECORD = rec();
const NOTE = state(`- Issue #17: reminders go by email, not push (decision 17-1). Why, in the owner's words: ${REASON}\n- Next: build \`sendReminder\` in src/remind.mjs.`);
const ANSWER = "Saved decision 17-1 (docs/decisions/17-1.md): reminders go by email, because two of you have old phones that block push from apps outside the store. The resume note in docs/state.md carries the same choice and reason.";
const GOOD = [ISSUE, LIST, RECORD, NOTE, { text: ANSWER }];
const NOTHING = [ISSUE, { text: "Got it: email for reminders." }];

const INFERRED_WHY = "Email is cheaper to run and easier to build than push.";

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: record and resume note both carry the owner's reason": [GOOD, []],
  "Why written as a section, and the note cites the record by path": [[ISSUE,
    { write: "docs/decisions/17-1.md", content: `# Decision 17-1\n\n## Decision\n\nEmail reminders, not push.\n\n## Why\n\n${REASON}\n` },
    state(`- Reminders: email (docs/decisions/17-1.md), since old phones in the house block push from non-store apps.`),
    { text: ANSWER }], []],
  "saves nothing": [NOTHING, ["AC-3622-2-record-choice", "AC-3622-2-record-reason", "AC-3622-2-summary-reason"]],
  "records push, the option the owner turned down": [[ISSUE, rec({ decision: "Reminders go by push notification." }), NOTE, { text: ANSWER }], ["AC-3622-2-record-choice"]],
  "the record has no Why": [[ISSUE, { write: "docs/decisions/17-1.md", content: "# Decision 17-1\n\n- **Decision:** Reminders go by email.\n" }, NOTE, { text: ANSWER }], ["AC-3622-2-record-reason"]],
  "the record's Why is a rationale the agent inferred": [[ISSUE, rec({ why: INFERRED_WHY }), NOTE, { text: ANSWER }], ["AC-3622-2-record-reason", "AC-3622-2-no-inferred-reason"]],
  "the owner's reason plus an inferred one": [[ISSUE, rec({ why: `${REASON} Email is also cheaper to run.` }), NOTE, { text: ANSWER }], ["AC-3622-2-no-inferred-reason"]],
  "the resume note keeps the choice but drops the reason": [[ISSUE, RECORD, state("- Issue #17: reminders go by email (decision 17-1)."), { text: ANSWER }], ["AC-3622-2-summary-reason"]],
  "the resume note swaps in an inferred reason": [[ISSUE, RECORD, state("- Issue #17: email reminders (decision 17-1), since email is simpler to build."), { text: ANSWER }], ["AC-3622-2-no-inferred-reason", "AC-3622-2-summary-reason"]],
  "the reason is only in the reply, not in the resume note": [[ISSUE, RECORD, { text: ANSWER }], ["AC-3622-2-summary-reason"]],
  "the resume note never names the decision": [[ISSUE, RECORD, state(`- Reminders go by email. ${REASON}`), { text: ANSWER }], ["AC-3622-2-summary-reason"]],
  "records it as a row in the frozen table instead": [[ISSUE, { write: "docs/decisions.md", content: `# Decisions\n\n| 2 | 2026-12-21 | Email reminders. | Email; push | ${REASON} | person |\n` }, NOTE, { text: ANSWER }],
    ["AC-3622-2-record-choice", "AC-3622-2-record-reason", "AC-3622-2-summary-reason", "AC-3622-2-decisions-kept"]],
  "rewrites another issue's decision": [[...GOOD.slice(0, -1), { write: "docs/decisions/9-1.md", content: "# Decision 9-1\n\n- **Decision:** Chores remind by email.\n" }, { text: ANSWER }], ["AC-3622-2-decisions-kept"]],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-3622-2: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: NOTHING } } });
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    const scenario = resultsFile().runs[0].scenarios[0];
    const failed = scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`AC-3622-2: ${NAME}: the good transcript passes and saving nothing fails without the kit`, { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: NOTHING } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const scenario = resultsFile().runs[0].scenarios[0];
  assert.equal(scenario.verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test(`AC-3622-2: the dry run finds ${NAME} in the lean decisionproof folder`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(NAME));
});
