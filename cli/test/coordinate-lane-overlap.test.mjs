import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const skill = readFileSync(new URL("../../.agents/skills/coordinate/SKILL.md", import.meta.url), "utf8");
const step = skill.match(/^2\. \*\*Pick work\.\*\*[\s\S]*?(?=^3\. )/m)?.[0];
const rule = step?.match(/^   - \*\*Check the overlap before every start\*\*.*$/m)?.[0];
assert.ok(rule, "the overlap rule is in step 2");

const unlabelled = { number: 14, labels: ["priority:1"] };
const issues = [
  { number: 11, labels: ["lane:b", "needs-human"] }, // Parked claim.
  { number: 12, labels: ["lane:b"] }, // Earlier pick in the sweep.
  { number: 13, labels: ["lane:a"] }, // Claim with no Modules line.
  unlabelled,
];

function inFlightArgument(inFlight, lane) {
  assert.match(rule, /listing every issue in flight, parked claims included, and every issue already picked earlier in this sweep/);
  const filter = "If the repo has `lane:*` labels, keep only issues with the candidate's lane label and issues with no `lane:*` label.";
  const listed = lane && rule.includes(filter)
    ? inFlight.filter(({ labels }) => labels.includes(lane) || !labels.some((label) => label.startsWith("lane:")))
    : inFlight;

  if (!listed.length) {
    assert.ok(rule.includes('Nothing in flight and nothing picked yet: pass `--in-flight ""`.'));
    if (inFlight.length) assert.ok(rule.includes('If the filtered list is empty, pass `--in-flight ""`.'));
    return '--in-flight ""';
  }
  return `--in-flight ${listed.map(({ number }) => number).join(",")}`;
}

test("AC-RULE-1: a lane sees its own issues and issues without a lane", () => {
  assert.equal(inFlightArgument(issues, "lane:b"), "--in-flight 11,12,14");
  assert.equal(inFlightArgument([issues[2]], "lane:b"), '--in-flight ""');
});

test("AC-RULE-2: a repo without lanes checks every claim and earlier pick", () => {
  const noLanes = issues.map(({ number, labels }) => ({ number, labels: labels.filter((label) => !label.startsWith("lane:")) }));
  assert.equal(inFlightArgument(noLanes), "--in-flight 11,12,13,14");
  assert.equal(inFlightArgument([]), '--in-flight ""');
});

test("AC-RULE-3: a claim without a lane counts for every lane", () => {
  for (const lane of ["lane:a", "lane:b", "lane:c"]) {
    assert.equal(inFlightArgument([unlabelled], lane), "--in-flight 14");
  }
});
