import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { conceptGaps, conceptWarnings, shapeErrors } from "../../.agents/skills/pyramid/scripts/plan-shape.mjs";

const checklist = readFileSync(new URL("../../.agents/skills/pyramid/scripts/CHECKLIST.md", import.meta.url), "utf8");
const rows = checklist.trim().split("\n").filter(line => line.startsWith("- S")).map(line => line.split(" | "));
const gaps = p => conceptGaps(p).map(g => g.id);
function full() {
  const names = ["Open a note", "Edit a note", "Sync a note", "Wireframe the editor", "Theme the editor",
    "Structure the editor", "Polish the editor", "Install locally", "Try a release candidate", "Public launch"];
  const milestones = names.map((title,i) => ({
    title, stage: [1,2,3,4,4,4,4,5,6,7][i], order: i+1, goals: ["note"], outcome: "When this is done, " + "Jay can open a note",
    slices: [{title: "Tracer bullet: Open a note", children: Array.from({length: 20}, (_,n) => ({
      id: i+"-"+n, writes: ["src/"+i+"/"+n], accept: "Read the saved note",
    }))}, {title: "Proof only: Observe a saved note", id: "proof-"+i}],
  }));
  return {goals: ["note"], milestones,
    evidence: Object.fromEntries(rows.filter(row => !row[5].startsWith("@")).map(r => [r[1],"See decision 23"]))};
}

test("a complete roadmap is quiet and each omitted textual concept names its owner", () => {
  const plan = full();
  assert.deepEqual(shapeErrors(plan), []);
  assert.deepEqual(gaps(plan), []);
  assert.equal(new Set(rows.map(r => r[1])).size, rows.length);
  for (const id of Object.keys(plan.evidence)) {
    const evidence = {...plan.evidence, [id]: "TBD"};
    const rule = rows.find(row => row[1] === id).join(" | ");
    const missing = conceptGaps({evidence}, {checklist:rule});
    assert.deepEqual(missing.map(g=>g.id), [id]);
    assert.ok(missing[0].name && missing[0].step);
  }
});
test("a new line works without code and skips require a reason", () => {
  const checklist = "- S4 | contrast | Contrast | Link a contrast check | 3 | contrast check";
  const check = p => conceptGaps(p,{checklist}).length;
  assert.equal(check({notes:"Run the contrast check"}),0);
  assert.equal(check({notes:"No contrast check", skippedStages:{4:" "}}),1);
  assert.equal(check({skippedStages:{4:"Command line only"}}),0);
  assert.equal(check({skippedStages:{4:"a\nb"}}),1);
});
test("shape, ready work, proof edges and UI order are checked structurally", () => {
  const p = full(), first = p.milestones[0].slices[0];
  for (const m of p.milestones) for (const c of m.slices[0].children) c.writes = ["shared"];
  first.children[0].after = ["proof-0"];
  first.title = "Backend";
  p.milestones[5].title = "Theme the editor";
  p.milestones.pop();
  for (const id of ["ready","proofs","slices","tracer","passes","coverage","launch"]) assert.ok(gaps(p).includes(id),id);
});
test("checklist problems stay advisory", () => {
  assert.match(conceptWarnings({}, {checklist:"- S4 | malformed"})[0], /unavailable/);
});
test("the design package and diagrams are distinct evidence", () => {
  const p = {notes:"scope.yaml, scenarios, package.yaml"};
  assert.ok(!gaps(p).includes("package") && gaps(p).includes("diagrams"));
  p.notes += " and C4 from arch.yaml";
  assert.ok(!gaps(p).includes("diagrams"));
});
test("trying the product as a user and a private owner trial are different checks", () => {
  const plan = {notes: "Open the app and use it as a user"};
  assert.ok(!gaps(plan).includes("user-test"));
  assert.ok(gaps(plan).includes("owner"));
  plan.notes += ". Schedule a private trial and fix each finding.";
  assert.ok(!gaps(plan).includes("owner"));
});
