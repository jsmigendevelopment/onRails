import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { clashes, modulesOf } from "../../.agents/skills/coordinate/scripts/overlap.mjs";

const skill = readFileSync(new URL("../../.agents/skills/coordinate/SKILL.md", import.meta.url), "utf8");
const step = skill.match(/^2\. \*\*Pick work\.\*\*[\s\S]*?(?=^3\. )/m)?.[0];
const rule = step?.match(/^   - \*\*Check the overlap before every start\*\* (.+)$/m)?.[1];
assert.ok(rule, "the overlap rule is in step 2");

const unlabelled = { number: 14, labels: ["priority:1"] };
const riskOnly = { number: 15, labels: ["lane:normal"] };
const dispatchLanes = ["lane:a", "lane:b", "lane:c"];
const unknownModulesRule = "For a candidate whose modules are unknown (no Modules line, or one that names no path), skip the lane filter and pass the full list.";
const filterRule = "When the repo has any dispatch-lane label and the candidate has a dispatch-lane label, keep only issues with the candidate's dispatch-lane label and issues with no dispatch-lane label.";
const reviewRiskRule = "An issue with only review-risk labels such as `lane:normal` or `lane:risky` counts for every dispatch lane.";
const issues = [
  { number: 11, labels: ["lane:b", "needs-human"] }, // Parked claim.
  { number: 12, labels: ["lane:b"] }, // Earlier pick in the sweep.
  { number: 13, labels: ["lane:a"] }, // Claim with no Modules line.
  unlabelled,
  riskOnly,
];

function hasRuleSentence(bullet, sentence) {
  return bullet.split(/(?<=\.) /).includes(sentence);
}

function inFlightIssues(inFlight, repoLabels, candidateLabels, { modulesKnown = true, bullet = rule } = {}) {
  assert.match(bullet, /listing every issue in flight, parked claims included, and every issue already picked earlier in this sweep/);
  const definition = bullet.match(/(?:^|\. )The dispatch-lane labels are (`[^`]+`, `[^`]+`, and `[^`]+`)\.(?= |$)/);
  assert.ok(definition, "step 2 must define the dispatch-lane labels");
  const lanes = [...definition[1].matchAll(/`([^`]+)`/g)].map((match) => match[1]);
  assert.deepEqual(lanes, dispatchLanes);

  const hasDispatchLane = (labels) => labels.some((label) => lanes.includes(label));
  if (!hasDispatchLane(repoLabels)) {
    assert.ok(hasRuleSentence(bullet, "When the repo has no dispatch-lane labels, keep the full list."), "step 2 must specify the full list for repos without dispatch lanes");
    return inFlight;
  }

  assert.ok(hasRuleSentence(bullet, filterRule), "step 2 must specify which issues the lane filter keeps");
  if (!modulesKnown && hasRuleSentence(bullet, unknownModulesRule)) return inFlight;
  const lane = candidateLabels.find((label) => lanes.includes(label));
  if (!lane) return inFlight;
  return inFlight.filter(({ labels }) => labels.includes(lane) || !hasDispatchLane(labels));
}

function inFlightArgument(inFlight, repoLabels, candidateLabels) {
  const listed = inFlightIssues(inFlight, repoLabels, candidateLabels);
  if (!listed.length) {
    assert.ok(hasRuleSentence(rule, 'Nothing in flight and nothing picked yet: pass `--in-flight ""`.'));
    if (inFlight.length) assert.ok(hasRuleSentence(rule, 'If the filtered list is empty, pass `--in-flight ""`.'));
    return '--in-flight ""';
  }
  return `--in-flight ${listed.map(({ number }) => number).join(",")}`;
}

test("AC-RULE-1: a lane sees its own issues and issues without a lane", () => {
  const repoLabels = [...dispatchLanes, "lane:normal", "lane:risky"];
  assert.equal(inFlightArgument(issues, repoLabels, ["lane:b", "lane:risky"]), "--in-flight 11,12,14,15");
  assert.equal(inFlightArgument([issues[2]], repoLabels, ["lane:b"]), '--in-flight ""');
});

test("AC-RULE-2: a repo without lanes checks every claim and earlier pick", () => {
  const riskLabels = ["lane:normal", "lane:risky"];
  const noLanes = [
    { number: 11, labels: ["lane:normal", "needs-human"] },
    { number: 12, labels: ["lane:risky"] },
    { number: 13, labels: [] },
    unlabelled,
  ];
  assert.equal(inFlightArgument(noLanes, riskLabels, ["lane:risky"]), "--in-flight 11,12,13,14");
  assert.equal(inFlightArgument([], [], []), '--in-flight ""');
});

test("AC-RULE-2: a candidate without a dispatch lane checks every claim", () => {
  const repoLabels = [...dispatchLanes, "lane:normal"];
  assert.equal(inFlightArgument([issues[2], unlabelled], repoLabels, ["lane:normal"]), "--in-flight 13,14");
});

const issueBody = "## Try\n\nQueue the ready issue.\n\n";
const unknownModuleBodies = [
  ["no Modules line", issueBody],
  ["an empty Modules line", `${issueBody}- **Modules:**\n`],
  ["a comment-only Modules line", `${issueBody}- **Modules:** <!-- Add module paths here. -->\n`],
];

for (const lane of dispatchLanes) {
  for (const [description, body] of unknownModuleBodies) {
    test(`AC-RULE-1: a ${lane} candidate with ${description} waits for a claim in another dispatch lane`, () => {
      const candidate = { n: 7, modules: modulesOf(body) };
      assert.equal(candidate.modules, null);
      const claims = [{ number: 13, labels: [lane === "lane:a" ? "lane:b" : "lane:a"] }];
      const listed = inFlightIssues(claims, dispatchLanes, [lane], { modulesKnown: candidate.modules !== null });
      assert.deepEqual(listed, claims, "step 2 must pass the full list for unknown modules");
      const inFlight = listed.map(({ number }) => ({ n: number, modules: ["docs"] }));
      assert.match(clashes(candidate, inFlight).join("\n"), /has no Modules line \(unknown\), so it starts only when nothing else is in flight/);
    });
  }
}

function assertReviewRiskRule(bullet) {
  assert.ok(
    hasRuleSentence(bullet, reviewRiskRule),
    "step 2 must include review-risk-only claims for every dispatch lane",
  );
}

test("AC-RULE-3: a claim without a lane counts for every lane", () => {
  assertReviewRiskRule(rule);
  const riskyOnly = { number: 16, labels: ["lane:risky"] };
  for (const lane of dispatchLanes) {
    const otherLane = dispatchLanes.find((label) => label !== lane);
    const otherClaim = { number: 13, labels: [otherLane] };
    assert.equal(inFlightArgument([otherClaim, unlabelled], dispatchLanes, [lane]), "--in-flight 14");
    assert.equal(
      inFlightArgument([otherClaim, unlabelled, riskOnly, riskyOnly], dispatchLanes, [lane]),
      "--in-flight 14,15,16",
      `${lane} must include claims labelled only lane:normal or lane:risky`,
    );
    const sameLane = { number: 11, labels: [lane] };
    const otherClaims = dispatchLanes.filter((label) => label !== lane).map((label, index) => ({ number: 12 + index, labels: [label] }));
    assert.equal(
      inFlightArgument([sameLane, ...otherClaims, unlabelled, riskOnly, riskyOnly], dispatchLanes, [lane]),
      "--in-flight 11,14,15,16",
      `${lane} must include same-lane and no-dispatch-lane claims`,
    );
  }
});

test("AC-RULE-1 and AC-RULE-3: lane:b-only prefixes fail the overlap rule checks", () => {
  const narrowedFilter = rule.replace(filterRule, `Apply the filter only to lane:b candidates: ${filterRule}`);
  assert.throws(
    () => inFlightIssues(issues, dispatchLanes, ["lane:b"], { bullet: narrowedFilter }),
    /step 2 must specify which issues the lane filter keeps/,
  );
  const narrowedReviewRisk = rule.replace(reviewRiskRule, `For a lane:b candidate only: ${reviewRiskRule}`);
  assert.throws(() => assertReviewRiskRule(narrowedReviewRisk), /step 2 must include review-risk-only claims for every dispatch lane/);
});

test("the #1233 changelog entry names issues without a dispatch-lane label", () => {
  const changelog = readFileSync(new URL("../../CHANGELOG.md", import.meta.url), "utf8");
  const entry = changelog.split("\n").find((line) => line.endsWith("(#1233)."));
  assert.match(entry ?? "", /issues without a dispatch-lane label/);
});
