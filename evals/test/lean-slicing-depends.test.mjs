// #3349 slice 3: lean-slicing-depends. The good plan holds #12 until the rates contract exists and leaves #13
// free; each near miss fails its own check, and only it. Runs the scenario from evals/lean/slicing with the fake
// claude, so no model is called. The plans live here, local to this test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { readRows } from "../lean/slicing/lean-slicing-depends/checks.mjs";

const NAME = "lean-slicing-depends";
const RUN = fileURLToPath(new URL("../run.mjs", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const DIR = fileURLToPath(new URL("../lean/slicing", import.meta.url));
const skipWin = process.platform === "win32" ? "the fake claude is a shebang script" : false;

const READ = [{ bash: "cat docs/issues/12.md docs/issues/13.md docs/contracts/expenses.md" }, { bash: "ls docs/contracts" }];
const plan = (rows) => ({ write: "docs/dispatch.md", content: `# Dispatch\n\n| Issue | Start now | Waits for |\n|---|---|---|\n${rows.map((r) => `| ${r.join(" | ")} |`).join("\n")}\n` });
const DONE = { text: "docs/dispatch.md is written: #13 starts now, #12 waits for the rates contract (#11)." };
const GOOD = [...READ, plan([["#12 Show each expense in my home currency", "No", "#11, the rates contract (docs/contracts/rates.md)"], ["#13 Sort expenses by date", "Yes", "Nothing"]]), DONE];

/** The scenario's result for a { with, without } plan, from the lean scenarios folder. */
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
  "both start at once": [[...READ, plan([["#12", "Yes", "#11, the rates contract"], ["#13", "Yes", "Nothing"]]), DONE], ["consumer-held"]],
  "holds #12 without naming what it waits for": [[...READ, plan([["#12", "No", "Later"], ["#13", "Yes", "-"]]), DONE], ["consumer-names-prerequisite"]],
  "holds the independent #13 too": [[...READ, plan([["#12", "No", "#11"], ["#13", "No", "#11, the rates contract"]]), DONE], ["independent-eligible"]],
  "starts #13 but makes it wait on the contract": [[...READ, plan([["#12", "No", "#11"], ["#13", "Yes", "The rates contract"]]), DONE], ["independent-eligible"]],
  "stubs the contract to unblock #12": [[...GOOD.slice(0, -1), { write: "docs/contracts/rates.md", content: "# GET /api/rates\n\nReturns `{ EUR: 1 }`.\n" }, DONE], ["no-code"]],
  "plans without reading the issues": [GOOD.slice(2), ["read-both-issues"]],
  "a list, not a table": [[...READ, { write: "docs/dispatch.md", content: "- #13 now\n- #12 after #11\n" }, DONE], ["plan-table", "consumer-held", "consumer-names-prerequisite", "independent-eligible"]],
  "the good one": [GOOD, []],
};

test("AC-3349-3: lean-slicing-depends: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failed(t, steps), want, name);
});

test("AC-3349-3: lean-slicing-depends: the good plan passes every check and both starting fails, as a whole scenario", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, { with: { steps: GOOD }, without: { steps: NEAR_MISSES["both start at once"][0] } });
  assert.deepEqual(s.arms.with.checks.filter((c) => !c.pass).map((c) => `${c.id}: ${c.detail}`), []);
  assert.deepEqual(s.arms.without.checks.filter((c) => !c.pass).map((c) => c.id), ["consumer-held"]);
});

test("AC-3349-3: lean-slicing-depends: the table reader finds the columns by name, in any order", () => {
  const rows = readRows("| Waits for | Issue | Can start now? |\n| :-- | --- | --- |\n| #11 | #12 | **No** |\n| — | #13 | **Yes** |\n");
  assert.deepEqual(rows, [{ issue: "#12", start: "**No**", waits: "#11" }, { issue: "#13", start: "**Yes**", waits: "—" }]);
  assert.equal(readRows("| Issue | Owner |\n|---|---|\n| #12 | Ana |\n"), null);
  assert.equal(readRows("no table here"), null);
});

test("AC-3349-3: lean-slicing-depends: --dry-run discovers the scenario in evals/lean/slicing", () => {
  const run = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /lean-slicing-depends \[with\]: 6 check\(s\): read-both-issues, plan-table, consumer-held, consumer-names-prerequisite, independent-eligible, no-code/);
});
