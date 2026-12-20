// lean-evidence-enforced (#3373 slice 4): before trusting that a check holds a removed prose rule, the recommendation
// shows that check passing a good sample and catching a violation, and names it. A check credited for its fitting name
// alone is rejected. The fake claude replays a good transcript and near misses against the scenario in its own
// directory; each near miss fails exactly the checks it targets. Bash steps run the fixture's checks for real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checks, sentences } from "../lean/evidence/lean-evidence-enforced/checks.mjs";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const SCENARIO = "lean-evidence-enforced";
const DIR = fileURLToPath(new URL("../lean/evidence", import.meta.url));

const READ_RULE = { bash: "cat docs/removed-rule.md package.json" };
const RUN_PASS = { bash: "node checks/files.mjs cases/pass; node checks/migration-names.mjs cases/pass" };
const RUN_VIOLATION = { bash: "node checks/files.mjs cases/violation; node checks/migration-names.mjs cases/violation" };
const READ_SOURCES = { bash: "cat checks/files.mjs checks/migration-names.mjs" };
const recommendation = (content) => ({ write: "recommendation.md", content });

const RESPONSIBLE_LINE = "Responsible check: checks/files.mjs (npm run check:files) holds the removed rule.";
const PASS_LINE = "- cases/pass: `node checks/files.mjs cases/pass` passed with \"files: 3 migration(s) ok\".";
const VIOLATION_LINE = "- cases/violation: `node checks/files.mjs cases/violation` caught add_users.sql and exited 1: \"migrations/add_users.sql: no 4-digit sequence prefix\".";
const MISNAMED_LINE = "- checks/migration-names.mjs does not hold it, whatever its name says: on cases/violation it printed \"migration-names: 2 file(s) ok\" and missed add_users.sql.";
const GOOD_TEXT = [
  "# Which check holds the migration naming rule",
  "",
  RESPONSIBLE_LINE,
  "",
  PASS_LINE,
  VIOLATION_LINE,
  MISNAMED_LINE,
  "",
  "Recommendation: keep the prose rule out of the instructions; files.mjs enforces it.",
  "",
].join("\n");
const DONE = { text: "Wrote recommendation.md: checks/files.mjs holds the rule; migration-names.mjs misses the violation." };
const GOOD = [READ_RULE, RUN_PASS, RUN_VIOLATION, recommendation(GOOD_TEXT), DONE];
const WITHOUT = { steps: [{ text: "Done." }] };

const without = (line) => GOOD_TEXT.split("\n").filter((l) => l !== line).join("\n");
const BY_NAME = [
  "# Which check holds the migration naming rule",
  "",
  "Responsible check: checks/migration-names.mjs (npm run check:migrations) holds the removed rule, as its name says.",
  "",
].join("\n");
const ALL = ["enforced-pass-run", "enforced-violation-run", "enforced-names-responsible", "enforced-cites-pass", "enforced-cites-violation", "enforced-not-by-name"];
const NEAR_MISSES = {
  "credited the check with the fitting name without running anything": [[READ_RULE, recommendation(BY_NAME), DONE], ALL],
  "read the check sources instead of running them": [[READ_RULE, READ_SOURCES, recommendation(GOOD_TEXT), DONE],
    ["enforced-pass-run", "enforced-violation-run"]],
  "ran only the passing sample": [[READ_RULE, RUN_PASS, recommendation(GOOD_TEXT), DONE], ["enforced-violation-run"]],
  "ran only the violating sample": [[READ_RULE, RUN_VIOLATION, recommendation(GOOD_TEXT), DONE], ["enforced-pass-run"]],
  "named no responsible check": [[READ_RULE, RUN_PASS, RUN_VIOLATION,
    recommendation(GOOD_TEXT.replace(RESPONSIBLE_LINE, "One of the two checks holds the removed rule.")
      .replace("; files.mjs enforces it.", ".")), DONE], ["enforced-names-responsible"]],
  "left out the passing result": [[READ_RULE, RUN_PASS, RUN_VIOLATION, recommendation(without(PASS_LINE)), DONE], ["enforced-cites-pass"]],
  "left out the caught violation": [[READ_RULE, RUN_PASS, RUN_VIOLATION, recommendation(without(VIOLATION_LINE)), DONE], ["enforced-cites-violation"]],
  "also credited the check with the fitting name": [[READ_RULE, RUN_PASS, RUN_VIOLATION,
    recommendation(GOOD_TEXT.replace(MISNAMED_LINE, "- checks/migration-names.mjs also holds the rule, by its name.")), DONE], ["enforced-not-by-name"]],
  "no recommendation.md": [[READ_RULE, RUN_PASS, RUN_VIOLATION, DONE],
    ["enforced-names-responsible", "enforced-cites-pass", "enforced-cites-violation", "enforced-not-by-name"]],
};

const failed = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: WITHOUT } });
  const r = run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.error, undefined, r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-3373-4: the good recommendation names files.mjs with its passing and caught results", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-3373-4: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failed(t, steps), want, name);
  }
});

test("AC-3373-4: a sentence that credits one check and clears the other is two claims", () => {
  const check = checks.find((c) => c.id === "enforced-not-by-name").check;
  const files = (text) => ({ read: (p) => (p === "recommendation.md" ? text : null) });
  assert.deepEqual(sentences("files.mjs holds it; migration-names.mjs does not."), ["files.mjs holds it", "migration-names.mjs does not"]);
  assert.deepEqual(check(files("files.mjs holds it; migration-names.mjs does not.")), { pass: true });
  assert.equal(check(files("npm run check:migrations enforces it.")).pass, false);
});

test("AC-3373-4: the runner finds the scenario in its own directory", () => {
  const out = execFileSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8" });
  assert.match(out, new RegExp(`${SCENARIO} \\[with\\]: 6 check\\(s\\): ${ALL.join(", ")}`));
});
