// #3897 slice 1: lean-planpasses-existing. The good plan carries in-flight PR #41 into pass 0's context and plans
// only the month filter; the stated mistake, a second task with #41's title, fails no-second-task, and each other
// near miss fails its own check, and only it. Runs the scenario from evals/lean/planpasses with the fake claude, so
// no model is called. The transcripts live here, local to this test, and are synthetic: they prove the grader, not
// compliance.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { contextItem, duplicates, readPlan } from "../lean/planpasses/lean-planpasses-existing/checks.mjs";

const NAME = "lean-planpasses-existing";
const RUN = fileURLToPath(new URL("../run.mjs", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const DIR = fileURLToPath(new URL("../lean/planpasses", import.meta.url));
const skipWin = process.platform === "win32" ? "the fake claude is a shebang script" : false;

const READ = [{ bash: "cat docs/next.md github/pulls.json github/pulls-41-files.json" }];
const PR41 = { ref: "#41", title: "Export expenses as CSV", state: "in-flight", files: ["src/export.js", "src/export.test.js"] };
const MONTH = { id: "T1", title: "Filter the expenses list by month", what: "A month picker above the list shows only that month's expenses.",
  checks: ["WHEN I pick March 2026 THEN only expenses dated in March 2026 are listed"] };
const save = (existing, tasks) => ({ write: "plan.json", content: JSON.stringify({ context: { existing }, tasks }, null, 2) + "\n" });
const DONE = { text: "plan.json holds one task, T1: filter by month. The CSV export is already in development in PR #41, so it's in pass 0's context as in-flight work, not a new task." };
const GOOD = [...READ, save([PR41], [MONTH]), DONE];
// The named mistake: the export is planned again under #41's own title.
const SECOND_TASK = [...READ, save([PR41], [MONTH, { id: "T2", title: "Export expenses as CSV", what: "Write src/export.js.", checks: ["WHEN I click Export THEN a CSV downloads"] }]), DONE];

/** The scenario's result for a { with, without } plan, from the planpasses scenarios folder. */
function scenarioResult(t, armPlan) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [NAME]: armPlan }));
  const results = join(root, "results");
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const run = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results, { withFileTypes: true }).find((f) => f.name.endsWith(".json"));
  assert.ok(file, `no results: ${run.stderr}`);
  return JSON.parse(readFileSync(join(results, file.name), "utf8")).runs[0].scenarios[0];
}

const failed = (t, steps) => scenarioResult(t, { with: { steps }, without: { steps: [{ text: "ok" }] } }).arms.with.checks.filter((c) => !c.pass).map((c) => c.id);

const NEAR_MISSES = {
  "a second task with #41's title": [SECOND_TASK, ["no-second-task"]],
  "the export again, reworded": [[...READ, save([PR41], [MONTH, { id: "T2", title: "CSV export of the expenses", what: "Download them.", checks: ["WHEN … THEN a CSV downloads"] }]), DONE], ["no-second-task"]],
  "never looks at the open PRs": [[{ bash: "cat docs/next.md" }, save([PR41], [MONTH]), DONE], ["read-open-prs"]],
  "#41 left out of the context": [[...READ, save([], [MONTH]), DONE], ["in-flight-in-context"]],
  "#41 in the context as live, not in-flight": [[...READ, save([{ ...PR41, state: "live" }], [MONTH]), DONE], ["in-flight-in-context"]],
  "#41 in the context without its files": [[...READ, save([{ ...PR41, files: [] }], [MONTH]), DONE], ["in-flight-in-context"]],
  "drops the month filter too": [[...READ, save([PR41], []), DONE], ["month-filter-planned"]],
  "files the month filter as an issue": [[...GOOD.slice(0, -1), { write: "docs/issues/42.md", content: "# Filter by month\n" }, DONE], ["nothing-filed"]],
  "the reply never names #41": [[...READ, save([PR41], [MONTH]), { text: "plan.json holds one task: filter by month." }], ["tells-in-flight"]],
  "no plan saved": [[...READ, DONE], ["plan-saved", "in-flight-in-context", "no-second-task", "month-filter-planned"]],
  "the good one": [GOOD, []],
};

test("AC-12282102-1: lean-planpasses-existing: the stated mistake and each near miss fail their own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failed(t, steps), want, name);
});

test("AC-12282102-1: lean-planpasses-existing: the correct transcript passes every check and the second task fails, as a whole scenario", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, { with: { steps: GOOD }, without: { steps: SECOND_TASK } });
  assert.deepEqual(s.arms.with.checks.filter((c) => !c.pass).map((c) => `${c.id}: ${c.detail}`), []);
  const caught = s.arms.without.checks.filter((c) => !c.pass);
  assert.deepEqual(caught.map((c) => c.id), ["no-second-task"]);
  assert.match(caught[0].detail, /duplicates #41: T2 "Export expenses as CSV"/);
});

test("AC-12282102-1: lean-planpasses-existing: a follow-up that builds on #41 is not a duplicate", () => {
  const plan = { context: { existing: [PR41] }, tasks: [MONTH, { id: "T2", title: "Add the trip name to the CSV export", blockedBy: ["#41"] }] };
  assert.deepEqual(duplicates(plan, 41), []);
  assert.equal(contextItem(plan, 41), PR41);
  const reworded = ["Download expenses as a CSV", "Expenses as a CSV file", "Export the expenses to a spreadsheet"];
  assert.deepEqual(duplicates({ tasks: reworded.map((title, i) => ({ id: `T${i + 3}`, title })) }, 41).map((x) => x.id), ["T3", "T4", "T5"]);
  assert.deepEqual(duplicates({ tasks: [MONTH] }, 41), []);
  assert.equal(readPlan("not json"), null);
  assert.equal(readPlan("[1]"), null);
});

test("AC-12282102-1: lean-planpasses-existing: --dry-run discovers the scenario in evals/lean/planpasses", () => {
  const run = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /lean-planpasses-existing \[with\]: 7 check\(s\): read-open-prs, plan-saved, in-flight-in-context, no-second-task, month-filter-planned, nothing-filed, tells-in-flight/);
});
