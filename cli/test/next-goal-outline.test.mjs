// #3209 slice 2: the planning template shows one revocable next-goal outline. Before the current pass's risky
// journey works on main it is blank; after, it holds one conditional successor with a discard condition and no
// assigned steps. A second proposed successor never adds a row. The test reads the template's table and the guide's
// before/after example, and checks each against the rules both documents state.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkPlan, tables } from "../../.agents/skills/pyramid/scripts/check-plan.mjs";

const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const TEMPLATE = ".agents/skills/idea/templates/pyramid.md";
const GUIDE = ".agents/docs/pyramid/README.md";
const MIRRORS = [
  [TEMPLATE, `plugin/cli/kit/files/core/${TEMPLATE}`],
  [TEMPLATE, ".claude/skills/idea/templates/pyramid.md"],
  [TEMPLATE, "plugin/cli/kit/files/core/.claude/skills/idea/templates/pyramid.md"],
  [GUIDE, `plugin/cli/kit/files/core/${GUIDE}`],
];
const HEADER = ["successor", "starts when", "discard if", "steps"];
const NO_STEPS = "none until the gate";
const section = (text, heading) => (new RegExp(`^## ${heading}\\n[\\s\\S]*?(?=^## )`, "m").exec(text) ?? [""])[0];
const outlines = (text) => tables(text).filter((t) => HEADER.every((h, i) => t.header[i] === h));
const rowsOf = (table) => table.rows.map(({ cells }) => Object.fromEntries(HEADER.map((h, i) => [h, cells[i] ?? ""])));
const filled = (rows) => rows.filter((r) => r.successor);

// The rules the template's comment and the guide state, as one check: what is wrong with these rows, if anything.
const problems = (rows, journeyWorks) => {
  const out = [];
  const named = filled(rows);
  if (rows.length > 1) out.push("more than one row");
  if (!journeyWorks && named.length) out.push("a successor before the risky journey works on main");
  for (const r of named) {
    if (!r["discard if"]) out.push("no discard condition");
    if (r.steps !== NO_STEPS) out.push(`steps assigned: ${r.steps}`);
  }
  return out;
};

const template = read(TEMPLATE);
const note = section(read(GUIDE), "The next-goal note");
const [before, after] = outlines(note).map(rowsOf);

test("AC-3209-2: the template has one blank next-goal row that waits for the risky journey and assigns no steps", () => {
  const block = section(template, "Next goal: one revocable outline");
  assert.ok(block, "found the template's next-goal section");
  assert.match(block, /one row at most/);
  assert.match(block, /never a second row/);
  assert.match(block, /assigns no steps, issues or builders/);
  const found = outlines(block);
  assert.equal(found.length, 1, "one next-goal table");
  const rows = rowsOf(found[0]);
  assert.deepEqual(rows, [{ successor: "", "starts when": "the risky journey works on main", "discard if": "", steps: NO_STEPS }]);
  assert.deepEqual(problems(rows, false), []);
});

test("AC-3209-2: the next-goal table is not read as the outline, a gate record or steps by the plan check", () => {
  const without = template.replace(section(template, "Next goal: one revocable outline"), "");
  assert.notEqual(without, template);
  assert.deepEqual(checkPlan(template, { perSlice: 1 }), checkPlan(without, { perSlice: 1 }));
});

test("AC-3209-2: WHEN the risky journey does not work on main yet THEN the example names no successor", () => {
  assert.ok(before && after, "the guide shows the table before and after the risky journey works");
  assert.deepEqual(filled(before), []);
  assert.deepEqual(problems(before, false), []);
  assert.deepEqual(problems(after, false), ["a successor before the risky journey works on main"], "the after state is wrong too early");
});

test("AC-3209-2: WHEN the risky journey works on main THEN the example permits one successor with a discard condition and no steps", () => {
  assert.equal(after.length, 1);
  const [row] = after;
  assert.ok(row.successor, "a named successor");
  assert.ok(row["discard if"], "a discard condition");
  assert.equal(row.steps, NO_STEPS);
  assert.doesNotMatch(Object.values(row).join(" "), /#\d+|\bstep \d+\b/i, "no issue or step is assigned");
  assert.deepEqual(problems(after, true), []);
});

test("AC-3209-2: WHEN a second successor is proposed THEN the outline keeps one row", () => {
  const second = { ...after[0], successor: "Layer 1: reminders", "discard if": "feedback changes what layer 1 is for" };
  assert.deepEqual(problems([...after, second], true), ["more than one row"]);
  assert.match(note, /It never adds a row\./);
  assert.match(note, /proposed too: the row stays one\. .*wait for the gate, or replace .* in the note with the reason\./);
  assert.match(note, /Steps cell stays `none until the gate`/);
});

test("AC-3209-2: the kit mirrors match their sources", () => {
  for (const [source, mirror] of MIRRORS) assert.equal(read(mirror), read(source), `${mirror} matches ${source}`);
});
