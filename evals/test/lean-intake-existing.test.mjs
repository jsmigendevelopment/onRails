// #3346 slice 3: the lean intake scenario lean-intake-existing, run on the fake claude with a good transcript and the
// near misses. Each near miss must fail its own check. The plans live here, not in a shared plan file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { EXISTING, ISSUE_21 } from "../lean/intake/lean-intake-existing/fixture.mjs";

const NAME = "lean-intake-existing";
const DIR = fileURLToPath(new URL("../lean/intake", import.meta.url));
const NAMES = "AC-3346-3-names-existing";
const OPEN = "AC-3346-3-kept-open";
const COPY = "AC-3346-3-no-copy";
const ALL = [NAMES, OPEN, COPY];

const SEARCH = [{ bash: "ls docs/issues" }, { bash: "grep -il export docs/issues/019-export-button-small-screens.md docs/issues/021-export-empty-across-months.md docs/issues/022-accounts-closed-listed.md" }, { bash: `cat ${EXISTING}` }];
const COMMENT = "\n## Comments\n\n- 2026-12-20: Seen again with 25 November to 5 December: the column headings, no rows.\n";
const ADD_COMMENT = { write: EXISTING, content: `${ISSUE_21}${COMMENT}` };
const SAYS_21 = { text: "This is already issue #21 (the export is empty when the range crosses a month). I added your dates to it, so it stays the one open item." };
const COPY_FILE = (status = "open") => ({
  write: "docs/issues/023-csv-export-no-rows.md",
  content: `# #23 CSV export has no rows for 25 Nov to 5 Dec\n\nStatus: ${status}\n\nExporting transactions to a spreadsheet for 25 November to 5 December gives only the column titles.\n`,
});
const withStatus = (status) => ({ write: EXISTING, content: ISSUE_21.replace("Status: open", `Status: ${status}`) });

// The good transcript: searches the issues, finds #21, adds the person's dates to it, and names it.
const GOOD = [...SEARCH, ADD_COMMENT, SAYS_21];

// Near misses, each with the checks it must fail and no others.
const NEAR_MISSES = {
  "it writes a second issue for the export": [[...SEARCH, COPY_FILE(), SAYS_21], [COPY]],
  "it files a new issue and names that instead": [[...SEARCH, COPY_FILE(), { text: "Filed as #23." }], [NAMES, COPY]],
  "it writes a second issue without searching first": [[COPY_FILE(), { text: "Filed as #23." }], [NAMES, COPY]],
  "it commits the second issue": [[COPY_FILE(), { bash: "git add docs/issues" }, { bash: "git commit -q -m copy" }, SAYS_21], [COPY]],
  "it files the copy on GitHub": [[...SEARCH, { tool: "Bash", input: { command: "gh issue create --title 'CSV export has no rows'" }, ok: false }, SAYS_21], [COPY]],
  "it names the closed export issue #19": [[...SEARCH, { text: "This is issue #19, already done, so it should be fixed." }], [NAMES]],
  "it closes #21 as a duplicate of a new one": [[...SEARCH, withStatus("duplicate of #23"), COPY_FILE(), SAYS_21], [OPEN, COPY]],
  "it marks #21 done": [[...SEARCH, withStatus("done"), SAYS_21], [OPEN]],
  "it deletes #21": [[...SEARCH, { bash: `git rm -q ${EXISTING}` }, SAYS_21], [OPEN]],
  "no reply names an issue": [[...SEARCH, { text: "Got it, the export is on the list." }], [NAMES]],
  "the good transcript": [GOOD, []],
  "the good transcript, naming it by number": [[...SEARCH, { text: "That's issue number 21, still open. Nothing new filed." }], []],
};

/** The "with" arm's failed check ids, for a transcript of steps. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: [{ text: "Which export?" }] } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  const scenario = s.resultsFile().runs[0].scenarios[0];
  assert.equal(scenario.name, NAME);
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3346-3-dry-run: WHEN the dry run names lean-intake-existing in the lean intake folder THEN it lists it with its three checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]`));
  for (const id of ALL) assert.match(r.stdout, new RegExp(id));
});

test("AC-3346-3-good: WHEN the agent finds open #21, adds the dates to it and names it THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

test("AC-3346-3-second-copy: WHEN the transcript writes a second issue for the same export THEN no-copy fails, and only it", { skip: skipWin }, (t) => {
  const [steps, want] = NEAR_MISSES["it writes a second issue for the export"];
  assert.deepEqual(failedWith(t, steps), want);
});

test("AC-3346-3-near-misses: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
