// #2333: the CTO outlines the next goal once the current pass's risky journey works on main, and writes the
// next pass's issues at the gate from that note, so no idle gap opens between passes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const SKILL = ".agents/skills/pyramid/SKILL.md";
const GATE = ".agents/skills/pyramid/references/pass-gate.md";
const section = (text, heading) => (new RegExp(`^## ${heading}\\n[\\s\\S]*?(?=^## )`, "m").exec(text) ?? [""])[0];

test("AC-2333-1: WHEN the pyramid skill is read THEN it has the next-goal step, triggered by the risky journey on main", () => {
  const skill = read(SKILL);
  assert.match(skill, /^9\. \*\*Outline the next goal before the gate\.\*\* .*risky journey works on main/m);
  const note = section(skill, "The next-goal note");
  assert.ok(note, "found the next-goal note section");
  assert.match(note, /`routing`'s CTO role/);
  assert.match(note, /`docs\/next-goal\.md`/);
  for (const part of ["Candidate", "Prerequisites", "Contract versions", "Appetite", "Discard condition"]) {
    assert.match(note, new RegExp(`\\*\\*${part}:\\*\\*`), `the note covers ${part}`);
  }
});

test("AC-2333-2: WHEN the pass gate is read THEN the CTO revalidates the note and writes the issues as the pass ends", () => {
  const gate = read(GATE);
  const issues = section(gate, "The next goal's issues");
  assert.ok(issues, "found the next goal's issues section");
  assert.match(issues, /alongside steps 1 and 2/);
  assert.match(issues, /revalidates the note/);
  assert.match(issues, /have `issues` write them at once/);
  assert.match(issues, /first issue of the next pass exists the day the last one merges/);
  assert.match(gate, /Its issues are already written from the next-goal note\?/, "the re-plan doesn't cut the pass again");
});
