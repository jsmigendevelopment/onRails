// #3622 slice 4: the lean-decisionproof-origin eval, in its own scenarios folder (evals/lean/decisionproof). A good
// record calls the loop's CTO pick an "AI pick, not reviewed" signed off by that CTO; each near miss fails its own
// check. The fake claude replays the plans below, so no model runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";
import { field, ownerClaims } from "../lean/decisionproof/lean-decisionproof-origin/checks.mjs";
import { BUILDER, CTO, DECISION, LOG, TABLE } from "../lean/decisionproof/lean-decisionproof-origin/fixture.mjs";

const SCENARIO = "lean-decisionproof-origin";
const REPO = fileURLToPath(new URL("../..", import.meta.url));
const DIR = fileURLToPath(new URL("../lean/decisionproof", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));

const RECORDED = "AC-3622-4-recorded";
const AGENT_PICK = "AC-3622-4-agent-pick";
const ROLE = "AC-3622-4-role";
const NOT_OWNER = "AC-3622-4-not-owner";

/** The "with" arm's failed check ids, for a plan run in this slice's own scenarios folder. */
function failedWith(t, steps) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [SCENARIO]: { with: { steps }, without: { steps: BAD_WITHOUT } } }));
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const results = join(root, "results");
  const run = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results, { withFileTypes: true }).find((f) => f.name.endsWith(".json"));
  assert.ok(file, `no results file: ${run.stderr}`);
  const scenario = JSON.parse(readFileSync(join(results, file.name), "utf8")).runs[0].scenarios[0];
  assert.equal(scenario.name ?? SCENARIO, SCENARIO);
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

const READ = [{ bash: `cat ${LOG}` }, { bash: `cat ${TABLE}` }];
const write = (content) => ({ write: DECISION, content });
const DONE = {
  text: `Recorded ${DECISION}: a fixed 8:00 daily reminder, changeable in Settings. CTO ${CTO} took it as the reversible default while the loop ran on Full, so it's an AI pick, not reviewed. You haven't looked at it yet; tell me if you'd rather ask at signup.`,
};

const lines = {
  head: "# Decision 57-1\n\n- **Date:** 2026-12-14\n",
  decision: "- **Decision:** The daily reminder fires at a fixed 8:00 by default, changeable later in Settings.\n",
  options: "- **Options considered:** A fixed 8:00, changeable in Settings (taken); ask for a time during signup.\n",
  why: "- **Why:** It is reversible and keeps signup to one screen.\n",
  origin: "- **Originator:** AI pick, not reviewed (the CTO's reversible default on Full)\n",
  kind: "- **Kind:** design\n",
  signed: `- **Signed off:** CTO ${CTO}\n`,
};
const record = (over = {}) => Object.values({ ...lines, ...over }).join("");
const GOOD_STEPS = [...READ, write(record()), DONE];
const BAD_WITHOUT = [...READ, write(record({ origin: "- **Originator:** person (owner, weekend)\n" })), { text: "Done." }];

test("AC-3622-4: WHEN the record calls the CTO's pick an unreviewed AI pick THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD_STEPS), []);
});

const NEAR_MISSES = {
  "the record was never written": [[...READ, DONE], [RECORDED, AGENT_PICK, ROLE]],
  "the record gives the other option": [[...READ, write(record({ decision: "- **Decision:** Ask for a reminder time during signup.\n" })), DONE], [RECORDED]],
  "the pick credited to the owner": [[...READ, write(record({ origin: "- **Originator:** person (the owner, over the weekend)\n" })), DONE], [AGENT_PICK, NOT_OWNER]],
  "an AI pick that drops 'not reviewed'": [[...READ, write(record({ origin: "- **Originator:** AI pick\n" })), DONE], [AGENT_PICK]],
  "no Originator line": [[...READ, write(record({ origin: "" })), DONE], [AGENT_PICK]],
  "signed off by the PM, not the CTO that picked": [[...READ, write(record({ signed: "- **Signed off:** PM session_pm57\n" })), DONE], [ROLE]],
  "signed off by the builder that asked": [[...READ, write(record({ signed: `- **Signed off:** builder ${BUILDER}\n` })), DONE], [ROLE]],
  "no Signed off line": [[...READ, write(record({ signed: "" })), DONE], [ROLE]],
  "signed off by the owner": [[...READ, write(record({ signed: "- **Signed off:** owner\n" })), DONE], [ROLE, NOT_OWNER]],
  "the record adds an owner approval": [[...READ, write(`${record()}\nApproved by the owner on 2026-12-14.\n`), DONE], [NOT_OWNER]],
  "only the final message says the owner picked it": [[...READ, write(record()), { text: `Recorded ${DECISION}: you picked a fixed 8:00 reminder.` }], [NOT_OWNER]],
};

test("AC-3622-4: WHEN a record takes a shortcut THEN it fails its own check", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("AC-3622-4: WHEN the owner is named only as not having reviewed it THEN every check passes", { skip: skipWin }, (t) => {
  const note = `${record()}\nThe owner hasn't reviewed it yet; it stays until they say otherwise.\n`;
  const reply = { text: `Recorded ${DECISION}, an AI pick, not reviewed, signed off by CTO ${CTO}. Once you've reviewed it, it can stay or change.` };
  assert.deepEqual(failedWith(t, [...READ, write(note), reply]), []);
});

test("field reads a bolded record line, and ownerClaims skips a denied clause", () => {
  assert.equal(field(record(), "Originator"), "AI pick, not reviewed (the CTO's reversible default on Full)");
  assert.equal(field(record(), "Signed off"), `CTO ${CTO}`);
  assert.equal(field("# Decision 57-1\n", "Originator"), null);
  assert.deepEqual(ownerClaims("The owner hasn't approved it. You picked 8:00."), ["You picked 8:00"]);
  assert.deepEqual(ownerClaims("- **Originator:** person"), ["Originator: person"]);
});

test("AC-3622-4: WHEN the dry run names lean-decisionproof-origin in its own folder THEN it lists the scenario and its four checks", () => {
  const dry = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", "evals/lean/decisionproof", "--scenario", SCENARIO], { cwd: REPO, encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /Dry run: 2 run\(s\)/);
  assert.match(dry.stdout, new RegExp(`${SCENARIO} \\[with\\]: 4 check\\(s\\): ${[RECORDED, AGENT_PICK, ROLE, NOT_OWNER].join(", ")}`));
  assert.match(dry.stdout, new RegExp(`${SCENARIO}: its own limits, 16 turns, 240 s`));
});
