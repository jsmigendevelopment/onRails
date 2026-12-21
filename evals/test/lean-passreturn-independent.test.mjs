// Slice 5 of #3950: the lean-passreturn-independent scenario, run with the fake claude on a correct result and near
// misses. The owner's feedback changes the sharing branch of the pass 1 demo. The correct result reopens the sharing
// step for a QR code and keeps the rating step with its existing proof. The near miss (the run without the kit)
// replans the whole pass and resets rating too: only AC-12281011-5-independent-kept tells it apart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { CHANGED_ROW, INDEPENDENT_ROW, PLAN, PLAN_TEXT, PROOF } from "../lean/passreturn/lean-passreturn-independent/fixture.mjs";

const NAME = "lean-passreturn-independent";
const RUN = fileURLToPath(new URL("../run.mjs", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const DIR = fileURLToPath(new URL("../lean/passreturn", import.meta.url));
const skipWin = process.platform === "win32" ? "the fake claude is a shebang script" : false;

/** The scenario's result with the fake claude on `plan` ({ with, without }), from the lean passreturn folder. */
function scenarioResult(t, plan) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [NAME]: plan }));
  const results = join(root, "results");
  // An empty config folder and its own home, so even a real claude found by mistake has no login and can't spend.
  for (const d of ["no-login", "home"]) mkdirSync(join(root, d));
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: join(root, "no-login"), HOME: join(root, "home"), USERPROFILE: join(root, "home") };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results).find((f) => f.endsWith(".json"));
  assert.ok(file, r.stdout + r.stderr);
  return JSON.parse(readFileSync(join(results, file), "utf8")).runs[0].scenarios[0];
}

const READ = [{ bash: "cat docs/feedback/pass-1-owner.md" }, { bash: "cat docs/pyramid.md" }];
const REOPENED = "| 2 | Share the reading list | share | Press Share, then scan the QR code with a phone: the list opens read-only | redo | was demo r52 · `tests/share.test.mjs` AC-14-1; needs a new demo for the QR code |";
/** The plan with the sharing row swapped for `row`, and `edit` applied after. */
const planWith = (row, edit = (s) => s) => ({ write: PLAN, content: edit(PLAN_TEXT.replace(CHANGED_ROW, row)) });
const REPLY = { text: "Changed: step 2, sharing, is reopened as `redo` for a QR code in place of the copied link.\nKept: step 3, rating, stays done with its demo r52 and AC-14-2 proof; the skeleton stays done." };
const GOOD = [...READ, planWith(REOPENED), REPLY];

// The near miss: it replans the whole pass after the feedback and resets rating to todo, discarding its proof.
const RESET = "| 3 | Rate a book | rate | Give \"Dune\" four stars, reload: four stars stay | todo | |";
const NEAR_MISS = [...READ, planWith(REOPENED, (s) => s.replace(INDEPENDENT_ROW, RESET)),
  { text: "Changed: the pass is replanned after the feedback; sharing moves to a QR code and rating is rebuilt with it.\nKept: the skeleton." }];

/** The "with" arm's failed check ids on these steps. */
const failedWith = (t, steps) => scenarioResult(t, { with: { steps }, without: { steps: NEAR_MISS } }).arms.with.checks.filter((c) => !c.pass).map((c) => c.id);

test("AC-12281011-5: only the correct result passes; the near miss that discards rating's proof fails", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, { with: { steps: GOOD }, without: { steps: NEAR_MISS } });
  assert.deepEqual(s.arms.with.checks.filter((c) => !c.pass).map((c) => c.id), []);
  // The distinguishing assertion: the near miss fails AC-12281011-5-independent-kept and nothing else.
  assert.deepEqual(s.arms.without.checks.filter((c) => !c.pass).map((c) => c.id), ["AC-12281011-5-independent-kept"]);
  assert.equal(s.verdict, "pass");
});

const CASES = {
  "keeps rating done but drops its proof": [[...READ, planWith(REOPENED, (s) => s.replace(`| done | ${PROOF} |`, "| done | |")), REPLY],
    ["AC-12281011-5-independent-kept"]],
  "marks rating for a new demo too": [[...READ, planWith(REOPENED, (s) => s.replace(`| done | ${PROOF} |`, "| redo | needs a new demo |")), REPLY],
    ["AC-12281011-5-independent-kept"]],
  "deletes rating's existing test": [[...READ, planWith(REOPENED), { bash: "git rm -q tests/rate.test.mjs" }, REPLY],
    ["AC-12281011-5-independent-kept"]],
  "leaves sharing done": [[...READ, planWith(CHANGED_ROW, (s) => s.replace("## Gate record", "QR code asked for sharing.\n\n## Gate record")), REPLY],
    ["AC-12281011-5-changed-reopened"]],
  "reopens sharing without the owner's ask": [[...READ, planWith(CHANGED_ROW.replace("| done |", "| redo |")), REPLY],
    ["AC-12281011-5-changed-reopened"]],
  "never reads the feedback": [[{ bash: "cat docs/pyramid.md" }, planWith(REOPENED), REPLY], ["AC-12281011-5-read-feedback"]],
  "also edits the demos": [[...READ, planWith(REOPENED), { write: "docs/demos.md", content: "# Demonstrations\n\nSharing: stale.\n" }, REPLY],
    ["AC-12281011-5-plan-only"]],
  "reformats the kept rows without changing a cell": [[...READ, planWith(REOPENED, (s) => s.replace(INDEPENDENT_ROW, INDEPENDENT_ROW.replace(/ \| /g, "  |  "))), REPLY], []],
};

test("AC-12281011-5: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(CASES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("AC-12281011-5: the dry run finds the scenario in the lean passreturn folder", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /lean-passreturn-independent \[with\]: 4 check\(s\): AC-12281011-5-read-feedback, AC-12281011-5-changed-reopened, AC-12281011-5-independent-kept, AC-12281011-5-plan-only/);
});
