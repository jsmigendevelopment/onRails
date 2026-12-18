// #2318: the issue and the builder both try to prove the change wrong first. Readiness fails an `auto` check with no
// "catches:" note and an issue with no "Keeps working:" line; build's body check fails without a "Counterexample tried:"
// line or with a defect left unfixed; review and merge add nothing.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { counterexampleProblem } from "../../.agents/skills/build/scripts/check-counterexample.mjs";
import { linkProblems } from "../../.agents/skills/coordinate/scripts/pr-rules.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");
const readiness = join(root, ".agents/skills/issues/scripts/check-issue-readiness.mjs");
const bodyCheck = join(root, ".agents/skills/build/scripts/check-counterexample.mjs");

function run(script, body) {
  const result = spawnSync(process.execPath, [script, "-"], { cwd: tmp("onrails-2318-"), input: body, encoding: "utf8", env: safeEnv(), timeout: 5000 });
  assert.ifError(result.error);
  return { status: result.status, err: String(result.stderr) };
}

const keeps = "**Keeps working:** the list page for a signed-in owner.\n";
const scope = "\n## Out of scope\n\n- Editing items.\n";
const issue = (proof, keepsLine = keeps) =>
  `## Acceptance checks\n\n- [ ] \`auto\` AC-9-1: WHEN a visitor opens the list THEN it shows their items.\n  Proof — ${proof}\n\n${keepsLine}${scope}`;
const caught = "the list route test; catches: a build that shows another user's items.";

test("AC-2318-1: WHEN an `auto` check has no catches note THEN readiness fails and names the check", () => {
  assert.deepEqual(run(readiness, issue(caught)), { status: 0, err: "" });
  for (const proof of ["the list route test; a build that shows every item.", "the route test; `catches:` is quoted.", "the route test; catches:"]) {
    const result = run(readiness, issue(proof));
    assert.equal(result.status, 1, proof);
    assert.match(result.err, /^No catches note: AC-9-1 names no wrong build\./m, proof);
  }
  // An `agent` check needs judgement, not a wrong build.
  const agent = "## Acceptance checks\n\n- [ ] `agent` AC-9-1: WHEN a visitor opens the list THEN it looks right.\n\n";
  assert.deepEqual(run(readiness, `${agent}${keeps}${scope}`), { status: 0, err: "" });
});

test("AC-2318-1: WHEN an issue has no Keeps working line THEN readiness fails", () => {
  for (const line of ["", "**Keeps working:**\n", "<!-- Keeps working: the list page. -->\n", "```md\nKeeps working: the list page.\n```\n"]) {
    const result = run(readiness, issue(caught, line));
    assert.equal(result.status, 1, line);
    assert.match(result.err, /^Missing keeps-working line: add "Keeps working: <one existing caller that must still work>"\.$/m, line);
  }
  for (const line of ["Keeps working: the list page.\n", "- **Keeps working**: `pnpm dev` still serves /list.\n"]) {
    assert.deepEqual(run(readiness, issue(caught, line)), { status: 0, err: "" }, line);
  }
});

test("AC-2318-1: WHEN the issue template is filled in THEN it has a catches note and a Keeps working line", () => {
  const template = read(".agents/skills/issues/templates/slice.md");
  assert.match(template, /Proof — <test or fixture>; catches: /);
  assert.match(template, /^\*\*Keeps working:\*\* <!--/m);
});

test("AC-2318-2: WHEN build opens a PR THEN the body check needs a Counterexample tried line with the case and its result", () => {
  assert.deepEqual(run(bodyCheck, "Closes #9\n\nCounterexample tried: a signed-out request. Result: held\n"), { status: 0, err: "" });
  const missing = run(bodyCheck, "Closes #9\n\nChecks: all green.\n");
  assert.equal(missing.status, 1);
  assert.match(missing.err, /^Missing "Counterexample tried:" line\./);
  assert.match(counterexampleProblem("<!-- Counterexample tried: x. Result: held -->"), /^Missing/);
  assert.match(counterexampleProblem("Counterexample tried: Result: held"), /^Counterexample without a case/);
  assert.match(counterexampleProblem("Counterexample tried: two saves at once."), /^Counterexample without a result/);
  assert.equal(counterexampleProblem("- **Counterexample tried:** two saves at once · result: held"), null);
  const step = read(".agents/skills/build/SKILL.md");
  assert.match(step, /`node \.agents\/skills\/build\/scripts\/check-counterexample\.mjs <body-file>`/);
});

test("AC-2318-3: WHEN the counterexample finds a real defect THEN it is fixed before the PR opens, outside the 45 s search", () => {
  for (const result of ["found a crash on an empty list", "fails", "fixed", "broke the reload"]) {
    assert.match(counterexampleProblem(`Counterexample tried: an empty list. Result: ${result}`), /a found defect is fixed before the pull request opens/, result);
  }
  assert.equal(counterexampleProblem("Counterexample tried: an empty list. Result: fixed: it crashed; now it shows the empty state"), null);
  const skill = read(".agents/skills/build/SKILL.md");
  const open = skill.indexOf("12. **Open the pull request");
  const counter = skill.indexOf("**First, try to prove it wrong** (#2318)");
  assert.ok(open >= 0 && counter > open && counter < skill.indexOf("\n13. "), "the counterexample step sits in step 12");
  assert.match(skill, /Spend up to 45 seconds looking for one counterexample/);
  assert.match(skill, /The 45 seconds cover only the search\./);
  assert.match(skill, /Fix it before you open the pull request, however long the fix takes/);
});

test("AC-2318-4: WHEN review and merge run THEN they add no counterexample stage", () => {
  for (const path of [".agents/skills/pr-review/SKILL.md", ".agents/skills/coordinate/SKILL.md", ".agents/skills/coordinate/scripts/pr-rules.mjs"]) {
    assert.doesNotMatch(read(path), /Counterexample tried|check-counterexample|45 seconds/, path);
  }
  assert.deepEqual(linkProblems({ body: "Closes #9", branch: "feat/9-list", labels: [], author: "someone" }), []);
});
