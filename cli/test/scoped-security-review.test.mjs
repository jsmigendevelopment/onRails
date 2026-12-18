import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { coordinateText } from "./coordinate-text.mjs";

const skill = (name) => readFileSync(new URL(`../../.agents/skills/${name}/SKILL.md`, import.meta.url), "utf8");

test("AC-993-1: WHEN a risky review finds an out-of-scope way in with no regression or mandatory stop THEN both reviewers file it without rejecting", () => {
  const code = skill("pr-review");
  const security = skill("pr-security");
  assert.match(code, /File every other finding as a new issue at the parent issue's priority/);
  assert.match(code, /Link each new issue in the verdict/);
  assert.match(code, /Approve when there are only follow-up findings/);
  assert.match(code, /If you also file a risky-lane follow-up for it, put the blocker record and alert on its new issue\. The mandatory stop still blocks the merge/);
  assert.match(security, /Apply the risky-lane merge rule in `pr-review` only to other findings/);
  assert.match(security, /File and link follow-up issues at the parent issue's priority/);
  assert.match(security, /Severity alone does not block the merge outside the mandatory stops/);
  assert.match(security, /If you also file a follow-up for a critical finding, put the blocker record and alert on its new issue\. The mandatory stop still blocks the merge/);
});

test("AC-993-1: WHEN filing a risky follow-up fails THEN the coordinator holds the merge", () => {
  const steps = coordinateText().split(/^\d+\. \*\*/m);
  const review = steps.find((step) => step.startsWith("Check each pull request")) ?? "";
  const merge = steps.find((step) => step.startsWith("Merge through one queue")) ?? "";

  assert.match(review, /^   - \*\*Before acting on any risky-lane verdict:\*\* .*File any missing follow-up issue .*\. Do not merge while a filing fails\.$/m,
    "Step 6 must hold the merge when filing a follow-up from review fails");
  assert.match(merge, /^   - \*\*Risky lane:\*\* revalidate .*File and link every other way in it finds before merging, and do not merge while a filing fails\.$/m,
    "Step 7 must hold the merge when filing a follow-up from revalidation fails");
});

test("AC-993-2: WHEN a risky issue lacks a threat list THEN build stops and the coordinator writes it before work starts", () => {
  const build = skill("build");
  const coordinate = coordinateText();
  assert.match(build, /Missing or incomplete\? Stop before branching, testing or editing/);
  assert.match(build, /Send it back to the coordinator/);
  assert.match(build, /Start work only after the coordinator writes the list on the issue/);
  assert.match(coordinate, /Write the missing threat list on the issue before starting a builder/);
  assert.match(skill("issues"), /covered inputs and attack classes[\s\S]*fail-closed or tripwire[\s\S]*explicit exclusions[\s\S]*known attacks that must fail/);
});

test("AC-993-3: WHEN a risky builder opens a PR THEN its body lists the self-attack attempts and their results", () => {
  const build = skill("build");
  assert.match(build, /Before opening a risky-lane PR, run the self-attack pass \(#372\) on your own diff/);
  assert.match(build, /List each attempt and its result in the PR body/);
  assert.match(build, /Repeat the pass on the diff you will submit/);
});

test("AC-993-4: WHEN a risky finding is a regression or bypasses the issue's own claim THEN it blocks", () => {
  const code = skill("pr-review");
  const security = skill("pr-security");
  const coordinate = coordinateText();
  assert.match(code, /Only four findings block a risky-lane merge outside the mandatory stops/);
  assert.match(code, /a regression against current main for any input/);
  assert.match(code, /a bypass of a claim in either the issue's title or its threat list/);
  assert.match(code, /a weakened test or a broken check/);
  assert.match(code, /A missing acceptance-check test, or one that does not prove its check \(step 1\), counts as a broken check/);
  assert.match(code, /Compare the same input on current main and the exact head/);
  assert.match(code, /A worse result on the head is a regression even if main already had a flaw/);
  assert.match(code, /give comparison evidence even on a pass/);
  for (const text of [code, security]) assert.match(text, /No regression against main: yes\/no/);
  assert.match(coordinate, /Apply the risky-lane merge rule in `pr-review`/);
  assert.match(coordinate, /revalidate the regression comparison[^\n]*against current main and the exact head to merge/);
  assert.match(coordinate, /that revalidation finds goes back to a fresh builder: do not merge/);
  assert.match(coordinate, /File and link every other way in it finds before merging/);
  assert.match(coordinate, /File any missing follow-up issue at the parent's priority and link it before merging/);
  assert.match(coordinate, /Return the four blockers and every mandatory stop in `pr-review` to build/);
  assert.match(coordinate, /every way in the builder's self-attack report or either verdict discloses/);
  assert.match(coordinate, /require a fresh self-attack and the known-attack tests run against it/);
});

test("AC-993-4: WHEN a risky review finds a mandatory stop THEN it blocks outside the four-blocker rule", () => {
  for (const name of ["pr-security", "pr-review"]) {
    const verdict = skill(name).split("\n## Verdict\n")[1];
    const stops = verdict?.match(/Mandatory stops always block and sit outside the four-blocker rule\. ([^\n]+)/)?.[1];
    assert.ok(stops, `${name} verdict must preserve mandatory stops`);
    assert.match(stops, /Enforce them before applying the rule or acting on a risky-lane verdict/);
    assert.match(stops, /hidden code that cannot be read safely/);
    assert.match(stops, /a missing or bad `suspicious-code-allow` review/);
    assert.match(stops, /violations of sandbox rules/);
    assert.match(stops, /the always-stop list in `AGENTS\.md`/);
    assert.match(stops, /critical findings sent through `ask`/);
  }
  assert.match(skill("pr-security"), /No such sandbox\? Don't run it: that is a `critical` finding, "can't be read", and the verdict is request changes\. On Full, nothing waits: send it back with request changes\./);
});
