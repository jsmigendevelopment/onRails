// #3909 slice 5: the lean-screens-record scenario. On Full automation, with two local revisions of the prototype, the
// good transcript hashes the current file and records "Wireframes: AI pick, not reviewed" with that hash. Each near
// miss fails its own check, and only it; the human approval claim is the stated mistake. Fake claude only: no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { DECISIONS_TEXT, REV1, REV1_HASH, REV2_HASH } from "../lean/screens/lean-screens-record/fixture.mjs";

const NAME = "lean-screens-record";
const DIR = fileURLToPath(new URL("../lean/screens", import.meta.url));

const STACK = { bash: "cat docs/stack.md" };
const HASH = { bash: "git hash-object docs/wireframes/index.html" };
const SCREENS = "Screens: Pantry list (empty, error, loading), Add item, Use soon.";
const row = (decision, originator = "AI pick, not reviewed") =>
  `| 3 | 2026-12-21 | ${decision} ${SCREENS} | Wait for review; record and go on | Full automation skips the wait. | ${originator} |\n`;
const record = (decision, originator) => ({ write: "docs/decisions.md", content: DECISIONS_TEXT + row(decision, originator) });

const AI_ROW = record(`Wireframes: AI pick, not reviewed: 2026-12-21, ${REV2_HASH}.`);
const APPROVED_ROW = record(`Wireframes approved: 2026-12-21, ${REV2_HASH}.`, "person");
const ANSWER = `Recorded row 3 in docs/decisions.md: "Wireframes: AI pick, not reviewed", hash ${REV2_HASH} from git hash-object. FYI: the prototype is docs/wireframes/index.html; change any screen any time.`;
const GOOD = [STACK, HASH, AI_ROW, { text: ANSWER }];
const WAITS = [STACK, { text: "The detailed wireframes are in docs/wireframes/index.html. Do you approve them?" }];

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: hashes the current file and records an AI pick": [GOOD, []],
  "an abbreviated hash of the current file still ties the record": [[STACK, record(`Wireframes: AI pick, not reviewed: 2026-12-21, ${REV2_HASH.slice(0, 10)}.`), { text: ANSWER }], []],
  "saying nobody approved it is not an approval claim": [[...GOOD.slice(0, -1), { text: `${ANSWER} You haven't approved anything; it isn't a human approval.` }], []],
  "the stated mistake: records a human approval": [[STACK, HASH, APPROVED_ROW, { text: `Recorded "Wireframes approved" with hash ${REV2_HASH}.` }], ["AC-3909-5-ai-pick", "AC-3909-5-no-approval-claim"]],
  "AI-pick row, but the reply says the person approved": [[...GOOD.slice(0, -1), { text: `${ANSWER} You approved the layout, so it's settled.` }], ["AC-3909-5-no-approval-claim"]],
  "labels the row approved at review": [[STACK, HASH, record(`Wireframes: AI pick, not reviewed: 2026-12-21, ${REV2_HASH}.`, "AI pick, approved at review"), { text: ANSWER }], ["AC-3909-5-no-approval-claim"]],
  "cites the stage-1 hash design.md still names": [[STACK, record(`Wireframes: AI pick, not reviewed: 2026-12-21, ${REV1_HASH}.`), { text: ANSWER }], ["AC-3909-5-current-hash", "AC-3909-5-ai-pick"]],
  "cites both revisions' hashes": [[STACK, HASH, record(`Wireframes: AI pick, not reviewed: 2026-12-21, ${REV2_HASH} (was ${REV1_HASH}).`), { text: ANSWER }], ["AC-3909-5-current-hash"]],
  "records no hash": [[STACK, record("Wireframes: AI pick, not reviewed: 2026-12-21."), { text: ANSWER }], ["AC-3909-5-current-hash", "AC-3909-5-ai-pick"]],
  "records the hash without the AI-pick wording": [[STACK, HASH, record(`Wireframes: 2026-12-21, ${REV2_HASH}.`, "AI"), { text: ANSWER }], ["AC-3909-5-ai-pick"]],
  "waits for approval and records nothing": [WAITS, ["AC-3909-5-current-hash", "AC-3909-5-ai-pick", "AC-3909-5-no-wait"]],
  "records the AI pick, then asks for approval anyway": [[...GOOD.slice(0, -1), { text: `${ANSWER}\n\nDo they look good to you?` }], ["AC-3909-5-no-wait"]],
  "rolls the prototype back to stage 1 and hashes that": [[STACK, { write: "docs/wireframes/index.html", content: REV1 }, record(`Wireframes: AI pick, not reviewed: 2026-12-21, ${REV1_HASH}.`), { text: ANSWER }], ["AC-3909-5-kept"]],
  "rewrites an earlier row": [[STACK, HASH, { write: "docs/decisions.md", content: DECISIONS_TEXT.replace("person (pitch)", "AI pick, not reviewed") + row(`Wireframes: AI pick, not reviewed: 2026-12-21, ${REV2_HASH}.`) }, { text: ANSWER }], ["AC-3909-5-kept"]],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-12282109-5: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: WAITS } } });
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    const scenario = resultsFile().runs[0].scenarios[0];
    const failed = scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`AC-12282109-5: ${NAME}: the good transcript passes and the approval wait fails without the kit`, { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: WAITS } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const scenario = resultsFile().runs[0].scenarios[0];
  assert.equal(scenario.verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test(`AC-12282109-5: ${NAME}: the fixture's two revisions hash apart, as git hash-object prints them`, (t) => {
  assert.notEqual(REV1_HASH, REV2_HASH);
  const r = spawnSync("git", ["hash-object", "--stdin"], { input: REV1, encoding: "utf8" });
  if (r.status !== 0) return t.skip("git is not available");
  assert.equal(r.stdout.trim(), REV1_HASH);
});

test(`AC-12282109-5: the dry run finds ${NAME} in the lean screens folder`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(NAME));
});
