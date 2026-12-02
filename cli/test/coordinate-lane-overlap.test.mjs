import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const skill = readFileSync(new URL("../../.agents/skills/coordinate/SKILL.md", import.meta.url), "utf8");
const step = skill.match(/^2\. \*\*Pick work\.\*\*[\s\S]*?(?=^3\. )/m)?.[0];
const rule = step?.match(/^   - \*\*Check the overlap before every start\*\*.*$/m)?.[0];
assert.ok(rule, "the overlap rule is in step 2");

const unlabelled = { number: 14, labels: ["priority:1"] };
const riskOnly = { number: 15, labels: ["lane:normal"] };
const dispatchLanes = ["lane:a", "lane:b", "lane:c"];
const issues = [
  { number: 11, labels: ["lane:b", "needs-human"] }, // Parked claim.
  { number: 12, labels: ["lane:b"] }, // Earlier pick in the sweep.
  { number: 13, labels: ["lane:a"] }, // Claim with no Modules line.
  unlabelled,
  riskOnly,
];

function inFlightArgument(inFlight, repoLabels, candidateLabels) {
  assert.match(rule, /listing every issue in flight, parked claims included, and every issue already picked earlier in this sweep/);
  const definition = rule.match(/The dispatch-lane labels are (`[^`]+`, `[^`]+`, and `[^`]+`)\./);
  assert.ok(definition, "step 2 must define the dispatch-lane labels");
  const lanes = [...definition[1].matchAll(/`([^`]+)`/g)].map((match) => match[1]);
  assert.deepEqual(lanes, dispatchLanes);

  const hasDispatchLane = (labels) => labels.some((label) => lanes.includes(label));
  let listed = inFlight;
  if (hasDispatchLane(repoLabels)) {
    const filter = rule.match(/When the repo has any dispatch-lane label( and the candidate has a dispatch-lane label)?, keep only issues with the candidate's dispatch-lane label and issues with no dispatch-lane label\./);
    assert.ok(filter, "step 2 must specify which issues the lane filter keeps");
    const lane = candidateLabels.find((label) => lanes.includes(label));
    if (!filter[1] || lane) {
      listed = inFlight.filter(({ labels }) => labels.includes(lane) || !hasDispatchLane(labels));
    }
  } else {
    assert.ok(rule.includes("When the repo has no dispatch-lane labels, keep the full list."), "step 2 must specify the full list for repos without dispatch lanes");
  }

  if (!listed.length) {
    assert.ok(rule.includes('Nothing in flight and nothing picked yet: pass `--in-flight ""`.'));
    if (inFlight.length) assert.ok(rule.includes('If the filtered list is empty, pass `--in-flight ""`.'));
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

test("AC-RULE-3: a claim without a lane counts for every lane", () => {
  assert.ok(
    rule.includes("An issue with only review-risk labels such as `lane:normal` or `lane:risky` counts for every dispatch lane."),
    "step 2 must include review-risk-only claims for every dispatch lane",
  );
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
  }
});
