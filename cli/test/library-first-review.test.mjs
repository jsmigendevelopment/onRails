// #3210 slice 3: a reviewer verifying a project decision checks the configured library first, keeps the citation
// private, and still takes proof only from the issue, the diff and the checks. Both pr-review copies must say so.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const COPIES = [".agents/skills/pr-review/SKILL.md", ".claude/skills/pr-review/SKILL.md"];

/** The bullet that tells a reviewer how to verify a project decision, or "" when the skill has none. */
const verifyStep = (skill) => skill.split("\n").find((line) => /^\s*- \*\*A project decision to verify\*\*/.test(line)) ?? "";

/** What a reviewer following the step would get wrong. An empty list means the step holds. */
function problems(skill) {
  const step = verifyStep(skill);
  if (!step) return ["no decision-verify step"];
  const out = [];
  const search = step.indexOf("library_search");
  const readAt = step.indexOf("library_read");
  if (search < 0 || readAt < 0) out.push("does not name library_search and library_read");
  else if (readAt < search) out.push("reads before it searches");
  if (!/Check the library before any external research/.test(step)) out.push("library is not checked before external research");
  if (!/research-lookup\.mjs/.test(step)) out.push("no offline route without a connector");
  if (!/unavailable[^.]*not a miss/i.test(step)) out.push("unavailable coverage could read as a miss");
  if (!/library: research\//.test(step) || !/private notes, never in the verdict/i.test(step)) out.push("no private folder citation");
  if (!/not that the change works/i.test(step) || !/the issue, the diff and the check results are still the evidence/i.test(step))
    out.push("a library hit or builder assertion could stand as proof");
  return out;
}

test("AC-3210-3: WHEN a reviewer needs to verify a project decision THEN both pr-review copies point to library_search and library_read before external research, keep a private folder citation and still require evidence from the issue, diff and checks", () => {
  const texts = COPIES.map(read);
  assert.equal(verifyStep(texts[0]), verifyStep(texts[1]), "both copies carry the same step");
  for (const [i, text] of texts.entries()) assert.deepEqual(problems(text), [], COPIES[i]);
});

test("AC-3210-3: a synthetic copy without the independent evidence step is caught: a library hit or the builder's word is not proof", () => {
  const step = verifyStep(read(COPIES[0]));
  const noEvidence = step.replace(/ A library hit or the builder's word.*$/, " A library hit confirms the change.");
  assert.notEqual(noEvidence, step);
  assert.deepEqual(problems(`# skill\n${noEvidence}\n`), ["a library hit or builder assertion could stand as proof"]);
  assert.deepEqual(problems(`# skill\n${step}\n`), [], "the same fixture with the evidence step passes");
});

test("AC-3210-3: synthetic copies that go web-first, drop the citation or treat an outage as a miss are caught", () => {
  const step = verifyStep(read(COPIES[0]));
  const cases = {
    "library is not checked before external research": step.replace("Check the library before any external research.", "Search the web first, then the library."),
    "no private folder citation": step.replace(/ Keep the folder citation[^.]*\./, " Quote the folder in the verdict comment."),
    "unavailable coverage could read as a miss": step.replace(/ An unavailable library[^.]*\./, " An unavailable library means no evidence."),
    "no offline route without a connector": step.replace(/ Without one, run [^.]*\./, ""),
    "does not name library_search and library_read": step.replaceAll("library_search", "a search"),
  };
  for (const [want, fixture] of Object.entries(cases)) {
    assert.notEqual(fixture, step, want);
    assert.ok(problems(`# skill\n${fixture}\n`).includes(want), want);
  }
  assert.deepEqual(problems("# skill\n- Judge only the diff.\n"), ["no decision-verify step"]);
});
