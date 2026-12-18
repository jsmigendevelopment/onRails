// Tests for the pyramid skill's plan challenge (#2410): a "break the plan" read that runs only on a trigger, with a
// blind brief, a CLEAR / REVISE / NEEDS DECISION verdict, one recheck, an owner-list entry and one log line per plan.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { brief, challenger, firstAnswer, triggers } from "../../.agents/skills/pyramid/scripts/challenge.mjs";
import { addToOwnerList, judge, logLine, ownerEntry } from "../../.agents/skills/pyramid/scripts/challenge-verdict.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/pyramid/scripts/challenge.mjs", import.meta.url));
const NOW = "2026-12-18T12:00:00Z";

const HEAD = `# Tracer-bullet pyramid

## Slices

| Slice | Role | What a person can do after pass 1 |
|---|---|---|
| Shared list | core | Add and tick off items with a flatmate |
| Sign-in | support | Sign in and out |

## Outline: every pass

| Pass | Milestone | Slices | What "better" means, per slice | Status |
|---|---|---|---|---|
| 1 Works | pass-1 | all | thin and working | building |

## Current pass: steps

| # | Step | Slice | Try it | Size | Lines | After |
|---|---|---|---|---|---|---|
`;
const ROUTINE = [
  "| 1 | Add an item | Shared list | Type \"milk\" and press Enter: it shows at the top | 3 | about 200 lines | |",
  "| 2 | Tick an item off | Shared list | Click the box next to \"milk\": it is struck through | 2 | about 150 lines | 1 |",
  "| 3 | Sign in | Sign-in | Click Sign in, use the test user: your name shows in the header | 3 | about 200 lines | |",
  "| 4 | Sign out | Sign-in | Click Sign out: the sign-in page shows | 2 | about 100 lines | 3 |",
];
// Step 3 is a one-way door and comes after a step that isn't in the table: a broken dependency.
const SEEDED = [
  ROUTINE[0], ROUTINE[1],
  "| 3 | Move items to shared lists | Shared list | Open /list: your old items show in the new shared list | 5 · one-way: migrates every item into the shared table | about 300 lines | 9 |",
  "| 4 | Sign in | Sign-in | Click Sign in, use the test user: your name shows in the header | 3 | about 200 lines | |",
];
const plan = (rows) => `${HEAD}${rows.join("\n")}\n`;

const DECISION = `# Where the receipt photos live

- **Date:** 2026-12-18
- **Question:** Where do we keep the receipt photos?
- **Decision:** Keep the photos in R2, private, one bucket per environment.
- **Options considered:** R2; S3; the database as blobs.
- **Why:** R2 has no egress fees.
- **Originator:** AI pick, not reviewed.
`;

const NEEDS = `Verdict: NEEDS DECISION
Steps: 3
Why: the migration can't be undone and the planner and the challenger disagree on its order.
Option A: Keep step 3 as planned · default: step 3 waits until you answer · re-check: 2027-01-08
Option B: Copy the items first and switch over in a later step · default: step 3 waits until you answer · re-check: 2027-01-08
`;

test("AC-1: a seeded plan with a broken dependency and a one-way step triggers the challenge and gets REVISE naming the step", () => {
  const text = plan(SEEDED);
  const found = triggers(text);
  assert.ok(found.some((t) => t.id === "risky-step" && t.steps.includes("3")), JSON.stringify(found));
  // Even a challenger that clears it can't: the scripted checks failed step 3, so the floor is REVISE naming it.
  const cleared = judge(text, "Verdict: CLEAR\nWhy: looks fine.\n");
  assert.equal(cleared.verdict, "REVISE");
  assert.deepEqual(cleared.steps, ["3"]);
  const revised = judge(text, "Verdict: REVISE\nSteps: 3\nWhy: step 3 migrates every item and nothing undoes it.\n");
  assert.equal(revised.verdict, "REVISE");
  assert.deepEqual(revised.steps, ["3"]);
  assert.deepEqual(revised.problems, []);
});

test("AC-2: a routine plan that meets no trigger starts no challenge, and still gets its log line", () => {
  const dir = tmp();
  put(dir, "docs/pyramid.md", plan(ROUTINE));
  assert.deepEqual(triggers(plan(ROUTINE)), []);
  const r = spawnSync(process.execPath, [SCRIPT, "triage", "docs/pyramid.md", "--log", "log.jsonl", "--now", NOW], { cwd: dir, env: safeEnv(), encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /challenge: none/);
  const lines = readFileSync(join(dir, "log.jsonl"), "utf8").trim().split("\n");
  assert.equal(lines.length, 1);
  const line = JSON.parse(lines[0]);
  assert.deepEqual({ file: line.file, challenge: line.challenge, triggers: line.triggers, mode: line.mode }, { file: "docs/pyramid.md", challenge: "none", triggers: [], mode: "log-only pilot" });
});

test("AC-3: the challenger's brief holds the question and evidence but not the first answer", () => {
  const text = plan(SEEDED);
  const b = brief(text, { question: "Cut pass 1 into steps a person can try." });
  assert.match(b, /Cut pass 1 into steps a person can try\./);
  assert.match(b, /\| Shared list \| core \|/); // the evidence: the slices it must serve
  assert.match(b, /risky-step/); // which triggers fired, by kind only
  for (const answer of ["Move items to shared lists", "Tick an item off", "migrates every item"]) assert.doesNotMatch(b, new RegExp(answer));
  assert.match(firstAnswer(text), /Move items to shared lists/);
  const d = brief(DECISION);
  assert.match(d, /Where do we keep the receipt photos\?/);
  assert.match(d, /the database as blobs/);
  for (const answer of ["one bucket per environment", "no egress fees", "AI pick"]) assert.doesNotMatch(d, new RegExp(answer));
});

test("AC-3: reveal shows the first answer only after the challenger wrote its own", () => {
  const dir = tmp();
  put(dir, "docs/pyramid.md", plan(SEEDED));
  const run = (own) => spawnSync(process.execPath, [SCRIPT, "reveal", "docs/pyramid.md", "--own", own], { cwd: dir, env: safeEnv(), encoding: "utf8" });
  const none = run("own.md");
  assert.equal(none.status, 1);
  assert.doesNotMatch(none.stdout, /Move items/);
  put(dir, "own.md", "Step 3 should copy first. The switch is one-way, so it needs its own step after the copy is checked by a person.");
  const shown = run("own.md");
  assert.equal(shown.status, 0, shown.stderr);
  assert.match(shown.stdout, /Move items to shared lists/);
});

test("AC-4: a NEEDS DECISION result reaches the owner list as two options, each with a default and a re-check date, and holds only the affected steps", () => {
  const text = plan(SEEDED);
  const r = judge(text, NEEDS, { round: 2, now: NOW });
  assert.equal(r.verdict, "NEEDS DECISION");
  assert.deepEqual(r.problems, []);
  const entry = ownerEntry(r, { title: "docs/pyramid.md" });
  assert.match(entry, /step 3: Move items to shared lists/);
  assert.doesNotMatch(entry, /Add an item|Tick an item off|Sign in/);
  const options = entry.split("\n").filter((l) => /^\s+- \*\*[AB]\.\*\*/.test(l));
  assert.equal(options.length, 2);
  for (const o of options) assert.match(o, /If you do nothing: step 3 waits until you answer\. Re-check: 2027-01-08\./);
  const state = addToOwnerList("# State\n\n## To try\n\n- something\n", entry);
  assert.match(state, /## Waiting on you\n\n- ⏳ \*\*Plan challenge/);
  assert.match(addToOwnerList(state, entry), /## Waiting on you\n\n- ⏳[^]*\n- ⏳/); // a second entry goes under the same heading
});

test("a NEEDS DECISION without two full options, or with a past re-check date, is refused", () => {
  const text = plan(SEEDED);
  assert.match(judge(text, NEEDS.replace(/Option B:.*\n/, ""), { now: NOW }).problems.join("\n"), /two options/);
  assert.match(judge(text, NEEDS.replace(/ · default: [^·]*/, ""), { now: NOW }).problems.join("\n"), /Option A has no default/);
  assert.match(judge(text, NEEDS.replaceAll("2027-01-08", "2026-12-01"), { now: NOW }).problems.join("\n"), /re-check date .* is not after/);
  assert.match(judge(text, NEEDS.replace("Steps: 3", "Steps: 12"), { now: NOW }).problems.join("\n"), /step 12 isn't in the plan/);
});

test("one recheck only: the recheck ends CLEAR or NEEDS DECISION, and a third round is refused", () => {
  const text = plan(ROUTINE);
  assert.equal(judge(text, "Verdict: CLEAR\n", { round: 2 }).verdict, "CLEAR");
  assert.match(judge(text, "Verdict: REVISE\nSteps: 2\nWhy: x\n", { round: 2 }).problems.join("\n"), /recheck must end CLEAR or NEEDS DECISION/);
  assert.match(judge(text, "Verdict: CLEAR\n", { round: 3 }).problems.join("\n"), /one recheck/);
  assert.match(judge(text, "Looks fine to me.\n").problems.join("\n"), /no Verdict line/);
});

test("each trigger fires on its own", () => {
  const ids = (text, opts) => triggers(text, opts).map((t) => t.id);
  assert.deepEqual(ids(plan(ROUTINE), { parkedParent: true }), ["parked-parent"]);
  assert.deepEqual(ids(`${plan(ROUTINE)}\nOpen question: which list do guests see?\n`), ["open-input"]);
  assert.deepEqual(ids(`${plan(ROUTINE)}\nReplaces decision 2391-1.\n`), ["replaced-decision"]);
  const chain = [ROUTINE[0], ROUTINE[1], "| 3 | Rename an item | Shared list | Click \"milk\", type \"oat milk\": the new name shows | 2 | about 100 lines | 2 |", ROUTINE[2].replace("| 3 |", "| 4 |")];
  assert.deepEqual(ids(plan(chain)), ["dependent-chain"]);
  assert.deepEqual(ids(DECISION), []);
  assert.deepEqual(ids(DECISION.replace("receipt photos?", "receipt photos, which hold payment details?")), ["sensitive-decision"]);
});

test("the challenger is another model family when one is configured, and says so when none is", () => {
  const cto = "[routing]\ncto = \"Claude Fable 5.2\"\n";
  assert.deepEqual(challenger([{ label: "p", text: `${cto}challenger = "GPT-6.3"\n` }]), { model: "GPT-6.3", other: true, note: "another model family: GPT-6.3 challenges Claude Fable 5.2" });
  const same = challenger([{ label: "p", text: `${cto}challenger = "Claude Opus 5.5"\n` }]);
  assert.equal(same.other, false);
  assert.match(same.note, /no other model family configured/);
  assert.match(challenger([{ label: "p", text: cto }]).note, /no other model family configured.*\[routing\] challenger/);
});

test("the log line says whether a challenge ran and whether it caught what the scripts missed", () => {
  const text = plan(SEEDED);
  const r = judge(text, "Verdict: REVISE\nSteps: 1, 3\nWhy: step 1 has no empty state.\n");
  const line = JSON.parse(logLine({ file: "docs/pyramid.md", text, now: NOW, result: r, model: "GPT-6.3" }));
  assert.deepEqual({ challenge: line.challenge, steps: line.steps, beyondScripts: line.beyondScripts }, { challenge: "REVISE", steps: ["1", "3"], beyondScripts: ["1"] });
});
