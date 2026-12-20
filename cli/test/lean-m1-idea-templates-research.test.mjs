// #3093 slice 1: the research dossier template stays complete while it gets shorter, and both client copies stay aligned.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { INDEX_COLUMNS, LABELS, parseIndex } from "../../.agents/skills/research/scripts/check-research.mjs";

const at = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const COPIES = [".agents/skills/idea/templates/research.md", ".claude/skills/idea/templates/research.md"];
const text = (path) => readFileSync(at(path), "utf8").replaceAll("\r\n", "\n");
const bytes = (s) => Buffer.byteLength(s, "utf8");

// UTF-8 bytes of each copy on origin/aimain before #3093 (both copies were identical).
const BEFORE = 1788;

// Every field, path, label and rule a dossier writer needs. A shortcut that drops one fails here.
const HEADINGS = ["# <Topic>: research dossier", "## The question", "## Summary", "## Options compared", "## Evidence", "### A", "### B", "### C", "## Recommendation", "## Fact-check", "## Provenance"];
const REQUIRED = [
  // Store and claim labels.
  "research skill", "references/desk-research.md", "claims.csv ID", ...LABELS, 'Opinion says "I think"',
  // Date, and where the status and re-check date live.
  "**Date:** YYYY-MM-DD", "re-check date", "the index, `README.md`",
  // The question.
  "<One sentence.>", "**Why it matters:**", "**Constraints:**", "docs/vision.md", "docs/stack.md", "**What good looks like:**",
  // Summary: the synthesis rule other tests and the research skill rely on.
  "the pick", "its confidence", "the main reason", "Report only what's new against the brief's KNOWN list", "Leave out what it already holds",
  // Options.
  "At least three", '"Build it ourselves"', '"do nothing"', "count when real",
  "| Option | Strengths | Weaknesses | Cost | Fit |", "| A |", "| B |", "| C |",
  // Evidence and sources.
  "Per option", "read in full", "skimmed", "run", "only opinion", "a source", "a date", "verified or inferred",
  "**Gaps:**", "`gap` cells in coverage.md", '"not found in N searches"',
  // Recommendation and confidence.
  "**Pick:** <option>", "**Confidence:** <high, medium or low>, because <reason>", "**What would change the answer:**",
  // Fact-check.
  "A fresh session", "not the author", "fact-check.csv", "what changed", "what was confirmed", "couldn't be checked and why", "the effect on the recommendation and its confidence",
  // Provenance.
  "model, effort, harness and dates", "`<topic>/provenance.json`", "never copied here", "`<topic>/briefs/`", "verbatim",
];

/** What a dossier form is missing: required text, or a heading (in order). */
function missing(form) {
  const gone = REQUIRED.filter((s) => !form.includes(s));
  let from = 0;
  for (const h of HEADINGS) {
    const i = form.slice(from).search(new RegExp(`^${h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"));
    if (i < 0) gone.push(h);
    else from += i + h.length;
  }
  return gone;
}

/** The section under a `## ` heading. */
const section = (form, name) => (form.split(new RegExp(`^## ${name}\\n`, "m"))[1] ?? "").split(/^## /m)[0];

test("AC-12-1: both copies are identical and each is shorter than before", () => {
  const [agents, claude] = COPIES.map(text);
  assert.equal(claude, agents, "the .claude copy matches the .agents copy byte for byte");
  for (const path of COPIES) assert.ok(bytes(text(path)) < BEFORE, `${path}: ${bytes(text(path))} B, under ${BEFORE} B`);
});

test("AC-12-1: each copy keeps every field, path, label and rule, with headings in order", () => {
  for (const path of COPIES) assert.deepEqual(missing(text(path)), [], path);
  const summary = section(text(COPIES[0]), "Summary");
  assert.match(summary, /Report only what's new against the brief's KNOWN list/, "the KNOWN rule stays in Summary");
});

test("AC-12-1: no text moved to a file the template did not already name", () => {
  const before = ["references/desk-research.md", "claims.csv", "README.md", "docs/vision.md", "docs/stack.md", "coverage.md", "fact-check.csv", "provenance.json", "briefs/"];
  for (const path of COPIES) {
    const named = [...text(path).matchAll(/[\w<>.-]+(?:\/[\w<>.-]*)*\.(?:md|csv|json)\b|[\w<>-]+\/briefs\//g)].map((m) => m[0].replace(/^<topic>\//, ""));
    for (const n of named) assert.ok(before.includes(n), `${path} names ${n}, which the template did not name before`);
  }
});

test("AC-12-1: a comparison with conflicting evidence fills the question, options, sources, confidence and re-check", () => {
  const form = text(COPIES[0]);
  const dossier = form
    .replace("<Topic>", "Queue backend")
    .replace("<One sentence.>", "Which queue should hold build jobs?")
    .replace("<what a wrong pick breaks or costs>", "lost jobs on restart")
    .replace("<from docs/vision.md and docs/stack.md>", "Workers only, no paid service")
    .replace("<how we'll judge the options>", "survives a restart, under 50 ms per enqueue")
    .replace("<Three lines: the pick, its confidence, the main reason.>", "D1 table.\nConfidence low.\nThe two latency sources disagree.")
    .replace("| A | | | | |", "| A: D1 table | durable | polling | free | good |")
    .replace("| B | | | | |", "| B: Queues | push | paid tier | money | poor |")
    .replace("| C | | | | |", "| C: do nothing | none | jobs lost | free | poor |")
    .replace("### A\n", "### A\n\nC1 (measured, 2026-12-01, verified): 12 ms enqueue. C2 (vendor-claim, 2026-11-02, inferred): 80 ms enqueue. They conflict.\n")
    .replace("### B\n", "### B\n\nC3 (read-in-source, 2026-12-02, verified): needs the paid tier.\n")
    .replace("### C\n", "### C\n\nC4 (anecdote, 2026-12-03, inferred): restarts drop jobs.\n")
    .replace(/<`gap` cells[^>]*>/, "not found in 3 searches")
    .replace("<option>", "A")
    .replace("<high, medium or low>, because <reason>", "low, because C1 and C2 conflict")
    .replace("<the facts that would flip it>", "a second measurement near C2")
    .replace(/<A fresh session[^>]*>/, "Pending: a fresh session checks C1 to C4.");
  assert.doesNotMatch(dossier, /<(?!!--|topic>)[^>]*>/, "every placeholder is filled");
  assert.deepEqual(missing(dossier).filter((s) => HEADINGS.includes(s)), [HEADINGS[0]], "only the title placeholder changes; the other headings survive");
  assert.match(section(dossier, "The question"), /Which queue/);
  assert.equal((section(dossier, "Options compared").match(/^\| [ABC]:/gm) ?? []).length, 3);
  assert.match(section(dossier, "Evidence"), /C1 \(measured.*C2 \(vendor-claim.*conflict/s, "both conflicting sources are kept");
  assert.match(section(dossier, "Recommendation"), /\*\*Confidence:\*\* low, because C1 and C2 conflict/);
  // The re-check date goes where the template points: the index.
  const index = parseIndex(`| ${INDEX_COLUMNS.join(" | ")} |\n|${"---|".repeat(INDEX_COLUMNS.length)}\n| [Queue backend](queue.md) | Which queue? | none yet | 2026-12-20 | draft | 2027-03-20 | m · medium |\n`);
  assert.equal(index.rows[0]["re-check"], "2027-03-20");
  assert.match(form, /re-check date live in the index, `README\.md`/);
});

test("AC-12-1 contrast: a form missing a required field or instruction is caught", () => {
  const form = text(COPIES[0]);
  const cuts = [
    ["the Confidence field", (f) => f.replace(" **Confidence:** <high, medium or low>, because <reason>.", "")],
    ["the KNOWN rule", (f) => f.replace("Report only what's new against the brief's KNOWN list. ", "")],
    ["the re-check pointer", (f) => f.replace("Status and re-check date live in the index, `README.md`.", "")],
    ["a claim label", (f) => f.replace("vendor-claim, ", "")],
    ["the Gaps line", (f) => f.replace(/\*\*Gaps:\*\*.*\n/, "")],
    ["the Fact-check heading", (f) => f.replace("## Fact-check\n", "")],
    ["option C", (f) => f.replace("| C | | | | |\n", "").replace("### C\n", "")],
  ];
  for (const [name, cut] of cuts) {
    const bad = cut(form);
    assert.notEqual(bad, form, `${name}: the cut applies`);
    assert.notDeepEqual(missing(bad), [], `${name}: caught`);
  }
});
