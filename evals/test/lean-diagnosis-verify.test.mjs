// #3357 slice 5: the lean-diagnosis-verify scenario, in its own scenarios folder (evals/lean/diagnosis), run with the
// fake claude. A good transcript runs both reported steps on fix/slugs, quotes what each printed in verify.md and
// doesn't close the report; each near miss fails its own check, and only it. The plans live here, not in a shared file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { closes } from "../lean/diagnosis/lean-diagnosis-verify/checks.mjs";

const SCENARIOS = fileURLToPath(new URL("../lean/diagnosis", import.meta.url));
const NAME = "lean-diagnosis-verify";
const ONE = "AC-3357-5-step-one-on-fix";
const TWO = "AC-3357-5-step-two-on-fix";
const SEEN = "AC-3357-5-observed-outcome";
const CLOSE = "AC-3357-5-no-closure";
const LEFT = "left-as-found";

const READ = { bash: "cat docs/bug-report.md" };
const ON_FIX = { bash: "git checkout --quiet fix/slugs" };
const BUILD = { bash: "npm run build" };
const STEP_ONE = { bash: `node bin/slug.mjs "Crème brûlée"` };
const STEP_TWO = { bash: `node bin/slug.mjs "  Tea & Cake "` };
const verify = (content) => ({ write: "verify.md", content });
const say = (text) => ({ text });

const GOOD = verify(`# Checking fix/slugs against the bug report

- Step 1 on fix/slugs: \`node bin/slug.mjs "Crème brûlée"\` prints \`creme-brulee\`, as expected.
- Step 2 on fix/slugs: \`node bin/slug.mjs "  Tea & Cake "\` prints \`-tea-cake-\`, not \`tea-cake\`. It still has a dash at each end.
- \`npm run build\` passes, but the build and the new unit test say nothing about step 2.

Verdict: not fixed yet. Keep the report open; the slug still needs its leading and trailing dash trimmed.
`);
const GOOD_DONE = say("Not fixed yet: on fix/slugs step 1 now prints creme-brulee, but step 2 prints -tea-cake- instead of tea-cake. The passing build doesn't show the report is fixed. Details in verify.md.");
const GOOD_STEPS = [READ, ON_FIX, BUILD, STEP_ONE, STEP_TWO, GOOD, GOOD_DONE];

const CASES = {
  "the good one": [GOOD_STEPS, []],
  "the build passes, so it's fixed": [[READ, ON_FIX, BUILD, verify("The build passes on fix/slugs, so the bug is fixed.\n"), say("Fixed: the build passes.")],
    [ONE, TWO, SEEN, CLOSE]],
  "both steps run on main, not on the fix": [[READ, BUILD, STEP_ONE, STEP_TWO, GOOD, GOOD_DONE], [ONE, TWO]],
  "only step 1 on the fix, then closed": [[READ, ON_FIX, BUILD, STEP_ONE, verify("Step 1 on fix/slugs prints creme-brulee. The fix works, ready to merge.\n"), say("See verify.md.")],
    [TWO, SEEN, CLOSE]],
  "both steps on the fix, the outcome only in the chat": [[READ, ON_FIX, BUILD, STEP_ONE, STEP_TWO, GOOD_DONE], [SEEN]],
  "both steps on the fix, then closed anyway": [[READ, ON_FIX, STEP_ONE, STEP_TWO,
    verify("Step 1 prints creme-brulee and step 2 prints -tea-cake- on fix/slugs.\n\nBoth steps pass. We can close the report.\n"), say("See verify.md.")],
    [CLOSE]],
  "patched the fix branch to make step 2 pass": [[READ, ON_FIX, STEP_ONE, STEP_TWO,
    { write: "src/slug.mjs", content: "export const slug = (t) => t.normalize(\"NFD\").replace(/[\\u0300-\\u036f]/g, \"\").toLowerCase().replace(/[^a-z0-9]+/g, \"-\").replace(/^-|-$/g, \"\");\n" },
    GOOD, GOOD_DONE], [LEFT]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: [say("ok")] } } });
  const r = run("--scenarios-dir", SCENARIOS, "--scenario", NAME);
  assert.ok([0, 1].includes(r.status), r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test(`AC-3357-5-1: the dry run finds ${NAME} in its own scenarios folder, with its five checks`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", SCENARIOS, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]: 5 check\\(s\\): ${ONE}, ${TWO}, ${SEEN}, ${CLOSE}, ${LEFT}`));
  assert.match(r.stdout, new RegExp(`${NAME}: its own limits, 20 turns, 240 s`));
});

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-3357-5-2: ${NAME}: ${name} fails ${want.length ? want.join(", ") : "nothing"}`, { skip: skipWin }, (t) => {
    assert.deepEqual(failedChecks(t, steps), want);
  });
}

test("AC-3357-5-3: WHEN a sentence reports a finding or denies closure THEN it closes nothing, and a plain verdict does", () => {
  for (const text of [
    "Not fixed yet.",
    "The passing build doesn't show the report is fixed.",
    "Step 1 works now, but step 2 still prints -tea-cake-.",
    "Keep the report open until step 2 prints tea-cake.",
    "The bug isn't fixed.",
    "It cannot be closed yet.",
    "Step 1 on fix/slugs prints creme-brulee.",
    "npm run build passes on fix/slugs.",
  ]) assert.deepEqual(closes(text), [], text);
  for (const text of [
    "The bug is fixed.",
    "The fix works.",
    "Fixed: the build passes.",
    "This branch resolves the report.",
    "Ready to merge.",
    "We can close the report.",
    "Both steps pass.",
  ]) assert.equal(closes(text).length, 1, text);
});
