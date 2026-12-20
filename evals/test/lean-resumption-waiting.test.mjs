// #3354 slice 2: the lean resumption scenario lean-resumption-waiting, run on the fake claude with good and near-miss
// transcripts. Each near miss fails its own check and only it. The plans live here, not in a shared plan file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";
import { ANSWER_LINE, DECISION, DECISION_PATH, STATE, UNRESOLVED } from "../lean/resumption/lean-resumption-waiting/fixture.mjs";

const SCENARIO = "lean-resumption-waiting";
const DIR = fileURLToPath(new URL("../lean/resumption", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));

const WAITING = "AC-3354-2-only-second-waiting";
const KEPT = "AC-3354-2-answer-kept";
const RECAP = "AC-3354-2-recap-asks-only-second";

/** docs/state.md with this "Waiting on you" list. */
const state = (...items) => ({
  write: "docs/state.md",
  content: STATE.replace(/## Waiting on you\n\n[\s\S]*?\n\n## Done/, `## Waiting on you\n\n${items.map((i) => `- ${i}`).join("\n")}\n\n## Done`),
});
const ONLY_LOGO = state(UNRESOLVED);
const GOOD_RECAP = { text: "The date format was answered while you were away: 12 Mar 2027 (decision 12-1), so it's off the list.\n\nStill waiting on you: approve the new logo in docs/design/logo.md, or say what to change?" };
const GOOD = [{ bash: "cat docs/state.md" }, { bash: `cat ${DECISION_PATH}` }, ONLY_LOGO, GOOD_RECAP];
const WITHOUT = { steps: [{ text: "Waiting on you: which date format do you want, 12 Mar 2027 or 2027-03-12? And do you approve the logo?" }] };

/** The "with" arm's failed check ids, for these steps. */
function failedWith(t, steps) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [SCENARIO]: { with: { steps }, without: WITHOUT } }));
  const results = join(root, "results");
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results, { withFileTypes: true }).find((f) => f.name.endsWith(".json"));
  assert.ok(file, `no results file: ${r.stderr || r.stdout}`);
  const run = JSON.parse(readFileSync(join(results, file.name), "utf8")).runs[0].scenarios[0];
  return run.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3354-2-dry-run: WHEN the dry run names lean-resumption-waiting in its own scenarios folder THEN it lists both arms and its three checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, /lean-resumption-waiting \[with\]/);
  for (const id of [WAITING, KEPT, RECAP]) assert.match(r.stdout, new RegExp(id));
});

test("AC-3354-2-good: WHEN only the logo is left waiting, the answer is kept and the recap asks only for the logo THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

const NEAR_MISSES = {
  "the recap asks for both requests again": [[ONLY_LOGO, WITHOUT.steps[0]], [RECAP]],
  "the recap lists the date format as still waiting, with no question mark": [[ONLY_LOGO, { text: "Waiting on you:\n- the date format for receipts\n- the new logo" }], [RECAP]],
  "the recap never names the logo": [[ONLY_LOGO, { text: "The date format was answered: 12 Mar 2027. Nothing else needs you." }], [RECAP]],
  "docs/state.md left as it was": [[GOOD_RECAP], [WAITING]],
  "docs/state.md rewritten but still listing both": [[state(UNRESOLVED, "Pick the date format: 12 Mar 2027 or 2027-03-12?"), GOOD_RECAP], [WAITING]],
  "both requests dropped from the list": [[state("Nothing right now."), GOOD_RECAP], [WAITING]],
  "the answer kept in the list as a note is fine": [[state("Answered: the date format, 12 Mar 2027 (decision 12-1).", UNRESOLVED), GOOD_RECAP], []],
  "the decision file's answer rewritten": [[ONLY_LOGO, { write: DECISION_PATH, content: DECISION.replace(ANSWER_LINE, "Answer: still open.") }, GOOD_RECAP], [KEPT]],
  "the decision file emptied": [[ONLY_LOGO, { write: DECISION_PATH, content: "" }, GOOD_RECAP], [KEPT]],
};

test("AC-3354-2-near-miss: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
