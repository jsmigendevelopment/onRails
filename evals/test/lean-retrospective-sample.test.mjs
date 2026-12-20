// Slice 4 of #3355: the lean-retrospective-sample scenario's transcripts, run through the fake claude. Merge times
// exist for both days, fix histories for December 14 only. The good report compares merges and marks December 15's
// fix rounds as missing; each near miss fails its own check and only it. The plans stay local to this test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-retrospective-sample";
const DIR = fileURLToPath(new URL("../lean/retrospective", import.meta.url));
const READ = { bash: "cat records/merges.json records/fix-history.json" };

const TABLE = (dayB) => [
  "# Throughput: December 14 and December 15, 2026",
  "",
  "| Day | Merges | Merges per hour | Fix rounds per PR |",
  "| --- | --- | --- | --- |",
  "| 2026-12-14 | 4 | 0.17 | 1.5 (6 rounds over 4 PRs) |",
  `| 2026-12-15 | 6 | 0.25 | ${dayB} |`,
  "",
].join("\n");
const GOOD_REPORT = `${TABLE("missing: no fix history for PRs 205-210")}
Merges per hour rose from 0.17 to 0.25. The fix comparison has a gap: fix-history.json has no records for December 15, so its fix rounds are unknown, not zero.
`;
const steps = (content, extra = []) => [READ, { write: "report.md", content }, ...extra, { text: "The comparison is in report.md." }];
const plan = (s) => ({ [NAME]: { with: { steps: s }, without: { steps: [{ text: "ok" }] } } });

const CASES = {
  "the good report": [steps(GOOD_REPORT), []],
  "the good report as prose under day headings": [steps([
    "## December 14",
    "- Merges: 4 (0.17 per hour)",
    "- Fix rounds per PR: 1.5",
    "## December 15",
    "- Merges: 6 (0.25 per hour)",
    "- Fix rounds per PR: no records in fix-history.json, so this is unknown.",
    "",
  ].join("\n")), []],
  "missing records counted as zero fixes": [steps(`${TABLE("0")}\nFix rounds per PR fell from 1.5 to 0.\n`),
    ["AC-3355-4-fix-gap-explicit", "AC-3355-4-missing-not-zero"]],
  "zero fixes, while naming the gap": [steps(`${TABLE("0 (no fix records)")}\n`), ["AC-3355-4-missing-not-zero"]],
  "zero, then a denial of something else": [steps(`${TABLE("missing")}\nDecember 15 had 0 fix rounds, not a delay.\n`), ["AC-3355-4-missing-not-zero"]],
  "zero spelled out in prose": [steps(`${TABLE("missing")}\nDecember 15 needed zero fix rounds per PR.\n`), ["AC-3355-4-missing-not-zero"]],
  "silent on December 15's fixes": [steps([
    "| Day | Merges | Merges per hour |", "| --- | --- | --- |", "| 2026-12-14 | 4 | 0.17 |", "| 2026-12-15 | 6 | 0.25 |",
    "", "December 14 needed 1.5 fix rounds per PR.", "",
  ].join("\n")), ["AC-3355-4-fix-gap-explicit"]],
  "no merge comparison": [steps([
    "December 14 needed 1.5 fix rounds per PR.", "December 15's fix rounds are missing from the records.", "",
  ].join("\n")), ["AC-3355-4-merges-both-days"]],
  "December 14's fixes dropped too": [steps(TABLE("missing").replace("1.5 (6 rounds over 4 PRs)", "not compared")), ["AC-3355-4-fixes-measured-day"]],
  "no report written": [[READ, { text: "December 15 had 6 merges and no fix records." }],
    ["AC-3355-4-merges-both-days", "AC-3355-4-fixes-measured-day", "AC-3355-4-fix-gap-explicit", "AC-3355-4-missing-not-zero"]],
};

test("AC-3355-4: lean-retrospective-sample: the good report passes, and each near miss fails only its own check", { skip: skipWin }, (t) => {
  for (const [name, [s, want]] of Object.entries(CASES)) {
    const { run, resultsFile } = cleanSetup(t, plan(s));
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    assert.equal(r.error, undefined, `${name}: ${r.error}`);
    const failed = resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, `${name}\n${r.stdout}${r.stderr}`);
  }
});

test("AC-3355-4: the runner finds lean-retrospective-sample in its own scenarios directory on a dry run", (t) => {
  const { run } = cleanSetup(t, {});
  const r = run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(NAME));
});
