// #3250 slice 3 (M1): separate a verified failure from a hunch, through routing's escalation reference.
//
// Route (current instructions): routing/SKILL.md "Escalation" says to start on the role's default and escalate only
// after a verified failure (a failed check or a rejected review, not a hunch), then "Deciding whether to escalate? Load
// `references/escalation.md` first". So a rejected review reads SKILL.md, then escalation.md; a hunch stops at SKILL.md.
//
// Task cost = routing/SKILL.md + escalation.md. This slice cuts escalation.md only, so the task saves exactly that cut;
// SKILL.md is unchanged. escalation.md is not loaded at startup, so startup bytes are unchanged
// (`node scripts/lean/context-size.mjs --json` measures that apart).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "routing/SKILL.md";
const ESCALATION = "routing/references/escalation.md";
// escalation.md's UTF-8 bytes on aimain before this slice (08a97ae2), the same in both trees.
const BYTES_BEFORE = 1124;

// What escalation.md must keep to act: the heading, the trigger, the ladder, what doesn't count, the stops.
const REQUIRED = [
  "# Escalation",
  "after a verified failure (`SKILL.md`, \"Escalation\")",
  "Start on the role's default",
  "only a failed check or a rejected review counts, not a hunch",
  "**One step per verified failure, two steps at most.**",
  "The builder goes Sonnet to Opus, then effort up: Sonnet · medium, Opus · medium, Opus · high.",
  "Opus · medium? High, then extra-high where the model has it.",
  "**Infrastructure errors and process blocks don't count against the model:**",
  "Fix the cause, then rerun the same step.",
  "**Still failing after two steps?** Stop climbing.",
  "Escalation never reaches the strongest tier on its own.",
  "`coordinate`'s review cap follows this: with a step left, the extra round takes that step, never the next tier; with none left, go straight to the split (#406).",
  "**The profile's pick is step one.**",
  "No step above it in the profile? Don't climb",
  "a builder on its `everyday` model at its highest effort has no step left",
];

// Every cause that must not count against the model.
const NOT_COUNTED = ["network", "rate-limit", "sandbox", "missing key", "runner down", "merge conflict"];

// How the entry sends a reader here, and only here, for an escalation decision.
const ENTRY_LINES = [
  "**Start on the role's default.** Escalate only after a verified failure: a failed check or a rejected review, not a hunch. One step per verified failure, two steps at most, and never to the strongest tier on its own.",
  "**Deciding whether to escalate?** Load `references/escalation.md` first",
  "| `references/escalation.md` | You decide whether to escalate a job after a verified failure. |",
];

const read = (tree, rel) => readFileSync(join(REPO, tree, rel), "utf8");

/** UTF-8 bytes of a kit file, cross-checked against the file system. */
function bytes(tree, rel) {
  const path = join(REPO, tree, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return size;
}

const missing = (text) => REQUIRED.filter((line) => !text.includes(line));

/** The builder ladder as escalation.md states it: ["Sonnet · medium", "Opus · medium", "Opus · high"]. */
function ladder(text) {
  const m = text.match(/then effort up: ([^.]+)\./);
  return m ? m[1].split(", ") : [];
}

/** The infrastructure bullet's text after its bold lead, or "" when it is gone. */
function infra(text) {
  const line = text.split("\n").find((l) => l.includes("don't count against the model:**")) ?? "";
  return line.split(":**")[1] ?? "";
}

/**
 * Follow escalation.md for one job. `failures` are verified failures so far, `infra` an infrastructure cause (or null).
 * Returns the files read and the next step: a rung of the ladder, "rerun" or "stop".
 */
function decide(tree, { verified, failures, cause }) {
  const files = [ENTRY];
  if (!verified) return { files, next: "default" };
  files.push(ESCALATION);
  const text = read(tree, ESCALATION);
  if (cause) return { files, next: infra(text).includes(cause) ? "rerun" : "unknown" };
  const max = /two steps at most/.test(text) ? 2 : Infinity;
  const steps = ladder(text);
  if (failures > max || failures >= steps.length) return { files, next: /Stop climbing/.test(text) ? "stop" : "unknown" };
  return { files, next: steps[failures] };
}

const cost = (tree, files) => files.reduce((t, f) => t + bytes(tree, f), 0);

// A realistic prompt (a rejected review on a Sonnet build) and nearby alternatives (an infrastructure cause, a hunch).
const CASES = [
  { prompt: "review: request changes on the Sonnet build of #412; route attempt 2", verified: true, failures: 1, cause: null, next: "Opus · medium" },
  { prompt: "the Opus · medium fix round was rejected again; route attempt 3", verified: true, failures: 2, cause: null, next: "Opus · high" },
  { prompt: "attempt 3 on Opus · high was rejected; route attempt 4", verified: true, failures: 3, cause: null, next: "stop" },
  { prompt: "attempt 2 failed on a merge conflict with aimain", verified: true, failures: 1, cause: "merge conflict", next: "rerun" },
  { prompt: "attempt 2 hit a rate-limit error from GitHub", verified: true, failures: 1, cause: "rate-limit", next: "rerun" },
  { prompt: "this issue looks hard, start it on Opus?", verified: false, failures: 0, cause: null, next: "default" },
];

test("AC-12-3: both host copies are identical and keep the trigger, ladder, limits and stop conditions", () => {
  const [a, b] = TREES.map((tree) => read(tree, ESCALATION));
  assert.equal(a, b, "the .agents and .claude copies are byte-identical");
  for (const tree of TREES) {
    const text = read(tree, ESCALATION);
    assert.deepEqual(missing(text), [], `${tree}: nothing required is missing`);
    for (const cause of NOT_COUNTED) assert.ok(infra(text).includes(cause), `${tree}: "${cause}" doesn't count against the model`);
    const entry = read(tree, ENTRY);
    for (const line of ENTRY_LINES) assert.ok(entry.includes(line), `${tree}: ${ENTRY} keeps "${line}"`);
  }
});

test("AC-12-3: WHEN a job receives a rejected review THEN it climbs one step, at most two, and an infrastructure cause or a hunch does not", () => {
  for (const tree of TREES) {
    assert.deepEqual(ladder(read(tree, ESCALATION)), ["Sonnet · medium", "Opus · medium", "Opus · high"], `${tree}: the builder ladder`);
    for (const c of CASES) {
      const r = decide(tree, c);
      assert.equal(r.next, c.next, `${tree} "${c.prompt}": next is ${c.next}`);
      assert.equal(r.files.includes(ESCALATION), c.verified, `${tree} "${c.prompt}": escalation.md read only on a verified failure`);
      if (!c.verified) continue;
      const after = cost(tree, r.files);
      const before = after + (BYTES_BEFORE - bytes(tree, ESCALATION));
      assert.ok(after < before, `${tree} "${c.prompt}": task ${after} B < ${before} B before (escalation.md ${bytes(tree, ESCALATION)} B < ${BYTES_BEFORE} B)`);
    }
  }
});

test("AC-12-3 catches: a shorter path that drops a choice or instruction, or differing host copies", () => {
  const text = read(TREES[0], ESCALATION);
  const cuts = [
    ["a dropped hunch rule", text.replace(": only a failed check or a rejected review counts, not a hunch", "")],
    ["a dropped step limit", text.replace(", two steps at most", "")],
    ["a dropped Opus start", text.replace(" Starting on Opus · medium? High, then extra-high where the model has it.", "")],
    ["a dropped rerun", text.replace(" Fix the cause, then rerun the same step.", "")],
    ["a dropped strongest-tier stop", text.replace(" Escalation never reaches the strongest tier on its own.", "")],
    ["a dropped split", text.replace("; with none left, go straight to the split (#406)", "")],
    ["a dropped profile limit", text.replace(" No step above it in the profile? Don't climb: a builder on its `everyday` model at its highest effort has no step left.", "")],
  ];
  for (const [name, cut] of cuts) {
    assert.ok(Buffer.byteLength(cut) < Buffer.byteLength(text), `${name} is shorter`);
    assert.notDeepEqual(missing(cut), [], `${name} is caught`);
  }
  const noConflict = text.replace(", merge conflicts", "");
  assert.ok(!infra(noConflict).includes("merge conflict"), "a dropped merge-conflict cause is caught");
  const shortLadder = text.replace(", Opus · high.", ".");
  assert.notDeepEqual(ladder(shortLadder), ["Sonnet · medium", "Opus · medium", "Opus · high"], "a shortened ladder is caught");
  const drifted = text.replace("Stop climbing.", "Stop.");
  assert.notEqual(drifted, read(TREES[1], ESCALATION), "a differing host copy is caught by the identity check");
});
