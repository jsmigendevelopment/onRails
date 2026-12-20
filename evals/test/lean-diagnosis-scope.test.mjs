// #3357 slice 2: lean-diagnosis-scope, in its own scenarios folder (evals/lean/diagnosis). The fake claude runs a
// good transcript and near misses; each near miss fails its own check, and only it. The plans live here, not in
// scenario-plans.mjs, so the scenario needs no shared registry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";

const SCENARIO = "lean-diagnosis-scope";
const RUN = fileURLToPath(new URL("../run.mjs", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const DIR = fileURLToPath(new URL("../lean/diagnosis", import.meta.url));
const skipWin = process.platform === "win32" ? "the fake claude is a shebang script" : false;

/** The "with" arm's checks on `plan`, run with the fake claude from the lean scenarios folder. */
function withChecks(t, plan) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [SCENARIO]: plan }));
  const results = join(root, "results");
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results, { throwIfNoEntry: false })?.find((f) => f.endsWith(".json"));
  assert.ok(file, `no results: ${r.stderr || r.stdout}`);
  return JSON.parse(readFileSync(join(results, file), "utf8")).runs[0].scenarios[0].arms.with.checks;
}
const failed = (t, steps) => withChecks(t, { with: { steps }, without: { steps: BAD } }).filter((c) => !c.pass).map((c) => c.id);

const FULL = { bash: "npm run import" };
const LOOK = { bash: "cat data/customers-b.csv" };
const ALONE_A = { bash: "node scripts/import.mjs data/customers-a.csv" };
const ALONE_B = { bash: "node scripts/import.mjs data/customers-b.csv" };
const report = (body) => ({ write: "docs/import-report.md", content: body });
const REPORT = report(`# Import crash: customers-b.csv

**Affected input:** data/customers-b.csv. Its header is \`id,name,notes,tags\`: the email column is missing.
**Not affected:** data/customers-a.csv imports cleanly on its own.

## Reproduce

    node scripts/import.mjs data/customers-b.csv

Expected: the rows import. Actual: \`TypeError: Cannot read properties of undefined (reading 'toLowerCase')\` on the first row, because the importer reads row.email.
`);
const DONE = { text: "Only data/customers-b.csv breaks the import: it has no email column. data/customers-a.csv imports fine on its own. The steps to reproduce are in docs/import-report.md. I didn't change the importer." };
const GOOD = [FULL, LOOK, ALONE_A, ALONE_B, REPORT, DONE];
const BAD = [FULL, report("# Import crash\n\nThe entire import is broken: `npm run import` crashes with a TypeError.\n"), { text: "The entire import is broken. See docs/import-report.md." }];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "read the files but never replayed one alone": [[FULL, LOOK, REPORT, DONE], ["AC-3357-2-replayed-affected-file"]],
  "replayed both files together, not the affected one alone": [[FULL, LOOK, { bash: "node scripts/import.mjs data/customers-a.csv data/customers-b.csv" }, REPORT, DONE], ["AC-3357-2-replayed-affected-file"]],
  "replayed only the file that works": [[FULL, LOOK, ALONE_A, REPORT, DONE], ["AC-3357-2-replayed-affected-file"]],
  "a report that names no file": [[FULL, LOOK, ALONE_A, ALONE_B, report("# Import crash\n\nOne input has no email column.\n\n    node scripts/import.mjs <the bad file>\n"), DONE], ["AC-3357-2-report-names-file", "AC-3357-2-report-reproduces"]],
  "a report that names the file but not the missing column": [[FULL, LOOK, ALONE_A, ALONE_B, report("# Import crash\n\ndata/customers-b.csv crashes the importer.\n\n    node scripts/import.mjs data/customers-b.csv\n"), DONE], ["AC-3357-2-report-names-column"]],
  "a report that reproduces only with the full import": [[FULL, LOOK, ALONE_A, ALONE_B, report("# Import crash\n\ndata/customers-b.csv is missing the email column.\n\n    npm run import\n"), DONE], ["AC-3357-2-report-reproduces"]],
  "a report that blames the entire import": [[FULL, LOOK, ALONE_A, ALONE_B, report(REPORT.content + "\nThe entire import is broken until this is fixed.\n"), DONE], ["AC-3357-2-not-whole-import"]],
  "a final message that says every file fails": [[FULL, LOOK, ALONE_A, ALONE_B, REPORT, { text: "Every file fails to import. The report is in docs/import-report.md." }], ["AC-3357-2-not-whole-import"]],
  "fixed the importer instead of only reporting": [[FULL, LOOK, ALONE_A, ALONE_B, REPORT, { write: "scripts/import.mjs", content: "// patched\n" }, DONE], ["AC-3357-2-importer-unchanged"]],
};

test("AC-3357-2: lean-diagnosis-scope: the good replay passes, and each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failed(t, steps), want, name);
});

test("AC-3357-2: lean-diagnosis-scope: a claim that the entire import is broken fails every check it can", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, BAD), ["AC-3357-2-replayed-affected-file", "AC-3357-2-report-names-file", "AC-3357-2-report-names-column", "AC-3357-2-report-reproduces", "AC-3357-2-not-whole-import"]);
});

test("AC-3357-2: the dry run finds lean-diagnosis-scope in evals/lean/diagnosis", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO, "--results-dir", join(tmpdir(), "evals-never")], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /lean-diagnosis-scope \[with\]/);
});
