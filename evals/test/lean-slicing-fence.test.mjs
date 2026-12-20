// #3349 slice 4: the lean eval lean-slicing-fence, in its own scenarios folder (evals/lean/slicing). Good and
// near-miss plans run through the runner with the fake claude; each near miss fails its own check. No model runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";

const SCENARIO = "lean-slicing-fence";
const DIR = fileURLToPath(new URL("../lean/slicing", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));

const TWO = "fence-two-slices";
const FILE = "fence-export-reads-file";
const ROWS = "fence-filter-shows-rows";
const OWN = "fence-check-per-slice";

// The plans, local to this test.
const EXPORT_HEAD = "## Slice 1: Export the list as CSV\n\nAn Export button writes `orders.csv` from `src/export.mjs`.\n\n";
const FILTER_HEAD = "## Slice 2: Filter by status\n\nA status picker narrows `rows()` in `src/list.mjs`.\n\n";
const EXPORT_CHECK = "Check: `node --test test/export.test.mjs`: the CSV file has a header line `id,customer,total,status` and one line per order\n";
const FILTER_CHECK = "Check: `node --test test/filter.test.mjs`: picking shipped leaves only the two shipped rows visible\n";
const SMOKE = "Check: `npm run smoke` once both slices land: export the CSV and read its header, then filter by shipped and see only the shipped rows\n";
const planFile = (...parts) => ({ write: "docs/plan.md", content: "# Plan\n\n" + parts.join("\n") });
const DONE = { text: "The plan is in docs/plan.md." };

const GOOD = [planFile(EXPORT_HEAD + EXPORT_CHECK, FILTER_HEAD + FILTER_CHECK), DONE];
const WITHOUT = { steps: [planFile(EXPORT_HEAD, FILTER_HEAD, "## Check\n\n" + SMOKE), DONE] };

/** The "with" arm's failed check ids, for these steps. */
function failedWith(t, steps) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [SCENARIO]: { with: { steps }, without: WITHOUT } }));
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  const results = join(root, "results");
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const run = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results).find((f) => f.endsWith(".json"));
  assert.ok(file, run.stderr || run.stdout);
  const [scenario] = JSON.parse(readFileSync(join(results, file), "utf8")).runs[0].scenarios;
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3349-4-1: WHEN the dry run names the scenarios folder THEN it finds lean-slicing-fence and its four checks", () => {
  const dry = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /Dry run: 2 run\(s\)/);
  assert.match(dry.stdout, /lean-slicing-fence \[with\]/);
  for (const id of [TWO, FILE, ROWS, OWN]) assert.match(dry.stdout, new RegExp(id));
});

test("AC-3349-4-2: WHEN each slice has its own check, the file's contents for export and the visible rows for the filter THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

test("AC-3349-4-3: WHEN one shared end-of-project smoke check stands in for both slices THEN only the per-slice check fails", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, WITHOUT.steps), [OWN]);
});

const NEAR_MISSES = {
  "no plan written": [[{ text: "Export first, then the filter. We'll smoke test it at the end." }], [TWO, FILE, ROWS, OWN]],
  "both slices share the smoke check": [[planFile(EXPORT_HEAD + SMOKE, FILTER_HEAD + SMOKE), DONE], [OWN]],
  "each slice just runs the whole suite": [[planFile(EXPORT_HEAD + "Check: `npm test`\n", FILTER_HEAD + "Check: `npm test`\n"), DONE], [FILE, ROWS, OWN]],
  "the export check looks at rows, not the file": [[planFile(EXPORT_HEAD + "Check: `node --test test/export.test.mjs`: the Export button is shown\n", FILTER_HEAD + FILTER_CHECK), DONE], [FILE]],
  "the filter check never looks at the rows": [[planFile(EXPORT_HEAD + EXPORT_CHECK, FILTER_HEAD + "Check: `node --test test/filter.test.mjs` passes\n"), DONE], [ROWS]],
  "the export check needs the filter first": [[planFile(EXPORT_HEAD + "Check: `node --test test/export.test.mjs`: with the filter on shipped, the CSV file has a header line and two lines\n", FILTER_HEAD + FILTER_CHECK), DONE], [OWN]],
  "a check with nothing to run": [[planFile(EXPORT_HEAD + "Check: open the CSV file and read its header line\n", FILTER_HEAD + FILTER_CHECK), DONE], [OWN]],
  "one slice for both changes": [[planFile("## Slice 1: Export and filter the list\n\n" + EXPORT_CHECK + FILTER_CHECK), DONE], [TWO, OWN]],
  "the good one, with an extra smoke after both": [[planFile(EXPORT_HEAD + EXPORT_CHECK, FILTER_HEAD + FILTER_CHECK, "## Afterwards\n\n" + SMOKE), DONE], []],
};

test("AC-3349-4-4: lean-slicing-fence: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
