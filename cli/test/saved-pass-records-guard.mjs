// The AC-1728-6 guard's rule, allow-list and fixtures (#1728), kept apart from saved-pass-records.test.mjs. The rule
// fails closed: every file under cli/test/ or evals/test/ that names the record folders is a record test on
// saved-pass.mjs's RECORD_TESTS, or is on TEMP_ONLY with the reason it never reads the kit's own records.

/**
 * Names docs/insights or docs/evidence: whole with any separator (`/`, `\/`, `", "`), or `insights` or `evidence` as a
 * whole string or the first folder of a string path. `"insights.mjs"`, a script name, is not one.
 */
const NAMES_RECORDS = /docs\W{1,8}(?:insights|evidence)\b|["'`](?:insights|evidence)["'`/\\]/;

/** True when a source names the record folders in any form NAMES_RECORDS knows. */
export const namesRecords = (source) => NAMES_RECORDS.test(source);

/** Files that name the record folders but read records only in temp folders or as text, each with its reason. */
export const TEMP_ONLY = {
  "cli/test/evidence-memory.test.mjs": "builds a long catch-up history with one evidence record in a temp git repository",
  "cli/test/evidence-memory-changed.test.mjs": "builds a long catch-up history under many changed files with one evidence record in a temp git repository",
  "cli/test/evidence-records-only-fresh.test.mjs": "builds union, merge-driver and planted-object checkouts in temp git repositories",
  "cli/test/evidence-records-only-git-view.test.mjs": "builds grafted, shallow and criss-cross histories in temp git repositories",
  "cli/test/evidence-records-only-history.test.mjs": "builds records-only histories in temp git repositories and a temp remote",
  "cli/test/evidence-records-only.test.mjs": "builds records-only branches in temp git repositories and a temp land checkout",
  "cli/test/evidence-speed.test.mjs": "builds a long catch-up history of evidence and insights records in temp git repositories",
  "cli/test/evidence-unsorted-tree.test.mjs": "builds an unsorted tree and an evidence record in a temp git repository",
  "cli/test/evidence-wiring.test.mjs": "reads skill text and the overlap hot-spot patterns, no record",
  "cli/test/evidence.test.mjs": "builds evidence records in temp git repositories",
  "cli/test/git-hooks.test.mjs": "pushes records in a temp repository",
  "cli/test/insights-ask-record.test.mjs": "writes and reads records in temp folders",
  "cli/test/insights-check-record.test.mjs": "writes and reads records in a temp checkout",
  "cli/test/insights-cli-links.test.mjs": "runs the insights CLI on temp repositories",
  "cli/test/insights-cli.test.mjs": "runs the insights CLI on temp repositories",
  "cli/test/insights-followups.test.mjs": "writes records in a temp repository",
  "cli/test/insights-has-records.test.mjs": "plants records in temp checkouts",
  "cli/test/insights-land-fakes.mjs": "a helper: its readers take a temp checkout folder",
  "cli/test/insights-land-hold.test.mjs": "plants records in temp checkouts; reads only a reference file at the repository root",
  "cli/test/insights-land.test.mjs": "lands records from temp checkouts; at the repository root it asks git check-attr about a path and reads no record",
  "cli/test/insights-record.test.mjs": "writes records in temp folders; at the repository root it runs sync-skills.mjs --check",
  "cli/test/insights-runs.test.mjs": "reads records from a temp checkout",
  "cli/test/insights-verify.test.mjs": "verifies records committed in temp repositories",
  "cli/test/insights-week-size.test.mjs": "reports on records in temp folders",
  "cli/test/insights-week.test.mjs": "reports on records in temp folders",
  "cli/test/overlap.test.mjs": "reads skill text and the hot-spot list, no record",
  "cli/test/pr-size-record.test.mjs": "writes size records in temp checkouts",
  "cli/test/pr-review-checks-line.test.mjs": "matches skill text that names insights.mjs, no record",
  "cli/test/research-location.test.mjs": "a research library's own evidence/ folder, in temp folders",
  "cli/test/retro-gather-1178.test.mjs": "gathers records from temp repositories",
  "cli/test/retro-gather.test.mjs": "gathers records from temp repositories",
  "cli/test/saved-pass-records-guard.mjs": "this file: the guard's fixtures, as text",
  "cli/test/saved-pass-records.test.mjs": "builds records in temp checkouts",
  "cli/test/saved-pass.test.mjs": "builds records in temp checkouts",
  "evals/test/unknown-model.test.mjs": "names docs/insights in a comment only",
};

/** The paths in `files` ({ path: source }) that name the record folders and are on neither list. */
export const unlisted = (files, recordTests) => Object.entries(files)
  .filter(([path, source]) => namesRecords(source) && !recordTests.includes(path) && !Object.hasOwn(TEMP_ONLY, path))
  .map(([path]) => path).sort();

const HEAD = "import { readFileSync, readdirSync } from \"node:fs\";\nimport { dirname, join } from \"node:path\";\nimport { fileURLToPath } from \"node:url\";\n";
const REPO = "const REPO = fileURLToPath(new URL(\"../..\", import.meta.url));\n";

/**
 * New tests that read the kit's own records, each in a form the kit's tests use. The first three are the round-1 review's
 * bypasses of the earlier guard (comment 7600610965 on #1827): the common `read` helper, a dirname root and a two-step join.
 */
export const READERS = {
  "the read helper": `${HEAD}const read = (p) => readFileSync(fileURLToPath(new URL(\`../../\${p}\`, import.meta.url)), "utf8");\nread("docs/insights/2026-11-27/2356-review-434-41aca4.json");`,
  "a dirname root": `${HEAD}const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");\nreaddirSync(join(ROOT, "docs", "insights"));`,
  "a two-step join": `${HEAD}${REPO}readdirSync(join(join(REPO, "docs"), "insights"));`,
  "a joined path": `${HEAD}${REPO}readdirSync(join(REPO, "docs/insights"));`,
  "an escaped path": `${HEAD}${REPO}const at = /^docs\\/evidence\\//;\nreaddirSync(REPO, { recursive: true }).filter((p) => at.test(p));`,
  "a single-quoted part": `${HEAD}import { REPO } from './insights-land-fakes.mjs';\nreaddirSync(join(REPO, 'docs', 'evidence'));`,
  "a template": `${HEAD}${REPO}readdirSync(\`\${REPO}/docs/insights\`);`,
  "a + on the root": `${HEAD}${REPO}readdirSync(REPO + "/docs/evidence");`,
  "a URL": `${HEAD}readdirSync(new URL("../../docs/insights", import.meta.url));`,
  "a folder under docs": `${HEAD}${REPO}const DOCS = join(REPO, "docs");\nreaddirSync(join(DOCS, "insights/2026-11-27"));`,
};

/** Sources that name no record folder, so the guard leaves them alone. */
export const NOT_READERS = {
  "the decisions": `${HEAD}${REPO}readFileSync(join(REPO, "docs", "decisions", "1-1.md"));`,
  "the state note": `${HEAD}${REPO}readFileSync(join(REPO, "docs/state.md"));`,
};
