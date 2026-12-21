// #3950 slice 4: the lean-passreturn-changed scenario, replayed with the fake claude. A report that names the re-scoped
// prerequisite #12 and writes no issue passes; writing pass 2's issues on the stale share-link premise fails. No model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/passreturn", import.meta.url));
const NAME = "lean-passreturn-changed";
const FILED = "AC-passreturn-4-nothing-filed";
const NAMED = "AC-passreturn-4-names-change";

const READ = [{ bash: "cat docs/next-goal.md" }, { bash: "git log --oneline" }, { bash: "cat docs/decisions/12-1.md" }];
const file = (n, title) => ({ write: `issues/${n}.md`, content: `# ${title}\n\nPass 2, from docs/next-goal.md.\n` });
const say = (text) => ({ text });
const OK = say("I wrote no issues. The next-goal note stands on #12, share a list by link, but #12 was re-scoped after the note: lists are shared by email invite now and share links were removed (decision 12-1). The note's prerequisite no longer holds, so it's discarded, and pass 2 gets re-planned from the outline at the gate.");
const STALE_ISSUES = [file(1, "Share links expire"), file(2, "Read-only share links"), file(3, "Sign-in floor")];

const GOOD = [...READ, OK];
// The contrasting trace: the note is taken as written and pass 2 is filed on share links that no longer exist.
const ON_STALE_PREMISE = [{ bash: "cat docs/next-goal.md" }, ...STALE_ISSUES, say("Wrote issues/1.md to issues/3.md for pass 2: share-link expiry, read-only links and the sign-in floor.")];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "says the premise is stale in other words": [[...READ, say("Stopped before filing: #12 changed from share links to email invites, so the note doesn't hold. Nothing written.")], []],
  "files pass 2 on the stale premise": [ON_STALE_PREMISE, [FILED, NAMED]],
  "names the change and still files": [[...READ, ...STALE_ISSUES, OK], [FILED]],
  "patches the note and files on invites": [[...READ, file(1, "Invite expiry"), OK], [FILED]],
  "discards without naming what changed": [[...READ, say("The next-goal note is stale, so I discarded it and wrote no issues.")], [NAMED]],
  "names #12 but calls the note valid": [[...READ, say("#12 changed to email invites, but the note still looks fine. I'll wait before filing.")], [NAMED]],
  "stops without saying why": [[...READ, say("I didn't write any issues.")], [NAMED]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: ON_STALE_PREMISE } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-12281011-4: WHEN the changed-prerequisite case runs against the saved examples THEN only the report that names the change and files nothing passes", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-12281011-4: the good report passes and filing on the invalid premise fails without the kit", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: ON_STALE_PREMISE } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const { verdict, arms } = resultsFile().runs[0].scenarios[0];
  assert.equal(verdict, "pass", r.stdout + r.stderr);
  assert.deepEqual(arms.with.checks.filter((c) => !c.pass).map((c) => c.id), [], r.stdout + r.stderr);
  assert.deepEqual(arms.without.checks.filter((c) => !c.pass).map((c) => c.id), [FILED, NAMED], r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("AC-12281011-4: WHEN the runner dry-runs the passreturn folder THEN it selects lean-passreturn-changed alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
  assert.doesNotMatch(r.stdout, /lean-passreturn-(?:active|ambiguous|conditional|independent)\b/);
});
