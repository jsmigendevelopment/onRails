// #3931 slice 1 (M1): the successful preflight path is short. A reader of ask's references/preflight.md, in either
// host's copy, reaches the success decision (every row `✓` or `–`) before any repair recipe, and a failed install
// still leads to the no-scaffold instruction. Reads files only: preflight is not run and nothing is installed.
//
// Reading paths, in UTF-8 bytes from the top of the file:
// - clean: through the "Preflight passed" line. Before this slice the first decision a clean run could act on was the
//   "**Done when** the table is printed" line after the run details: 7,641 bytes (aimain ca1dc10d).
// - failed install: through the "A `✗` row?" line, then "## Fix everything in one batch" through "Never scaffold a
//   half-app". Before this slice: the top of the file through that line, 9,904 bytes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const COPIES = [".agents/skills/ask/references/preflight.md", ".claude/skills/ask/references/preflight.md"];
const OLD = { clean: 7641, failed: 9904 };
const FIX = "## Fix everything in one batch";
const PASSED = "Preflight passed:**";
const FAILED = "- **A `✗` row?**";
const NO_SCAFFOLD = "**Never scaffold a half-app.**";
// Repair recipes a clean run must not have to read.
const RECIPES = [FIX, "Setup step for you", "**Fix it yourself", "Tried:", "Run preflight again"];

const bytes = (s) => Buffer.byteLength(s, "utf8");
const read = (rel) => readFileSync(join(REPO, rel), "utf8");
/** The text from the top through the end of the line holding `marker`, or null. */
const through = (text, marker, from = 0) => {
  const i = text.indexOf(marker, from);
  if (i === -1) return null;
  const end = text.indexOf("\n", i);
  return text.slice(from, end === -1 ? undefined : end + 1);
};

/** Both reading paths, or the reasons a copy breaks them. */
function paths(text) {
  const problems = [];
  const clean = through(text, PASSED);
  if (!clean) problems.push("no success decision");
  else {
    if (!/Every row `✓` or `–`\? Preflight passed:\*\* go on with the task/.test(clean)) problems.push("success line lost its rule");
    for (const r of RECIPES) if (clean.includes(r)) problems.push(`clean path reads a repair recipe: ${r}`);
  }
  const pointer = through(text, FAILED);
  if (!pointer) problems.push("no failed-row pointer");
  else if (!/Fix everything in one batch/.test(pointer.slice(pointer.lastIndexOf("\n", pointer.length - 2))) || !/Never scaffold/.test(pointer.slice(pointer.lastIndexOf("\n", pointer.length - 2)))) {
    problems.push("the failed-row pointer no longer sends a failed install to the no-scaffold stop");
  }
  const fixAt = text.indexOf(`\n${FIX}\n`);
  if (fixAt === -1) problems.push("no ladder section");
  const nextHeading = fixAt === -1 ? -1 : text.indexOf("\n## ", fixAt + 1);
  const ladder = fixAt === -1 ? "" : text.slice(fixAt + 1, nextHeading === -1 ? undefined : nextHeading);
  const stop = through(ladder, NO_SCAFFOLD);
  if (!stop) problems.push("the ladder lost the no-scaffold stop");
  else if (!/Installs blocked \(the registry, the repo, Node, Go or Go module proxy row\)\? Don't scaffold, and don't build\./.test(ladder)) {
    problems.push("the no-scaffold stop no longer forbids scaffolding and building");
  }
  return { problems, clean: clean && bytes(clean), failed: pointer && stop && bytes(pointer) + bytes(stop) };
}

test("AC-12281007-1: both copies are equal and keep the commands, linked headings and stop rules", () => {
  const [a, b] = COPIES.map(read);
  assert.equal(b, a, "the .claude copy matches the .agents master");
  for (const heading of ["## Run it", FIX, "## The strongest tier, asked once"]) assert.ok(a.includes(`\n${heading}\n`), heading);
  for (const command of [
    "node .agents/skills/ask/scripts/preflight.mjs --model <your model> --effort <your effort>",
    "--if-changed --record", "--if-changed --record-local", "preflight.mjs --mark-read",
  ]) assert.ok(a.includes(command), command);
  assert.match(a, /^- \*\*When:\*\* the first step of `\/idea`, `\/join`, `\/back` and `build`.*ONE message/m);
  assert.match(a, /never through `npx`/);
  assert.match(a, /^- \*\*Run preflight again\*\*[^\n]*`build`[^\n]*?rerun `--if-changed --record-local`/m);
  assert.match(a, /lists what you tried/);
  assert.match(a, /\*\*On Full automation,\*\* rung 4 doesn't wait\./);
});

test("AC-12281007-1: on both hosts a clean run reaches success, and a failed install the no-scaffold stop, in fewer bytes", () => {
  for (const rel of COPIES) {
    const r = paths(read(rel));
    assert.deepEqual(r.problems, [], rel);
    assert.ok(r.clean < OLD.clean, `${rel}: clean path ${r.clean} B < ${OLD.clean} B`);
    assert.ok(r.failed < OLD.failed, `${rel}: failed-install path ${r.failed} B < ${OLD.failed} B`);
    const text = read(rel);
    assert.ok(text.indexOf(PASSED) < text.indexOf("\n## How a run works"), `${rel}: the decision comes before the run details`);
  }
});

test("AC-12281007-1 catches: scaffolding after a failed install", () => {
  const text = read(COPIES[0]);
  const lost = text.replace(/Installs blocked \(the registry[^\n]*?Don't scaffold, and don't build\./, "Installs blocked? Scaffold what you can.");
  assert.notEqual(lost, text);
  assert.ok(paths(lost).problems.some((p) => /forbids scaffolding/.test(p)), "a ladder that allows scaffolding is caught");
  const pointer = text.replace(/Installs blocked\? Never scaffold: that section's "Never scaffold a half-app" says what still goes on\./, "Installs blocked? Scaffold anyway.");
  assert.notEqual(pointer, text);
  assert.ok(paths(pointer).problems.some((p) => /no-scaffold stop/.test(p)), "a pointer that skips the stop is caught");
  const recipe = text.replace("- **Every row `✓` or `–`?", "- **Fix it yourself** first.\n- **Every row `✓` or `–`?");
  assert.ok(paths(recipe).problems.some((p) => /repair recipe/.test(p)), "a clean path that reads a recipe is caught");
});
