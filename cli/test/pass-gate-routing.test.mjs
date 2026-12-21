// #453: the pass gate's audit and re-plan point to `routing`, not to a tier, so a profile override (`cto = ...`)
// applies to the re-plan and the Jobs table decides the audit. Also two nice-to-haves from the round 2 review
// of #452: the ban in cto-writes-issues.test.mjs must catch every shape of the Jobs table, and `idea` step 9
// must not wait on a yes that is never asked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { LIMIT, passSummary } from "../src/audit-lineage.mjs";

const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const GATE = ".agents/docs/pyramid/references/pass-gate.md";
const step = (text, n) => (new RegExp(`^${n}\\. \\*\\*[\\s\\S]*?(?=^${n + 1}\\. |^\\*\\*On Full)`, "m").exec(text) ?? [""])[0];

// Any way of naming a tier, a model or an effort for a job. The gate leaves all of it to `routing`.
const TIER_WORDS = [/\b(strongest|everyday|cheaper|fast)\b/i, /\b(Fable|Opus|Sonnet|Haiku)\b/, /\b(low|medium|high|extra-high) effort\b/i,
  /\b(Strongest|Everyday|Fast) · /];

test("AC-453-1: WHEN pass-gate.md is read THEN it names no model tier, model or effort", () => {
  const text = read(GATE);
  for (const re of TIER_WORDS) assert.doesNotMatch(text, re, `pass-gate.md names a tier: ${re}`);
});

test("AC-453-1: WHEN the re-plan (step 4) is read THEN it points to routing's CTO role and its command, and keeps the ask", () => {
  const replan = step(read(GATE), 4);
  assert.match(replan, /^4\. \*\*Re-plan\.\*\*/, "found step 4");
  assert.match(replan, /`routing`'s CTO role/);
  assert.match(replan, /node \.agents\/skills\/routing\/scripts\/roles\.mjs cto/);
  assert.match(replan, /the profile wins/);
  assert.match(replan, /Below Full, ask first \(see `routing`\)/);
});

test("AC-453-1: WHEN the audit (step 1) is read THEN it points to the Pass-gate audit row of routing's Jobs table", () => {
  const audit = step(read(GATE), 1);
  assert.match(audit, /^1\. \*\*A fresh audit\.\*\*/, "found step 1");
  assert.match(audit, /"Pass-gate audit" row in `routing`'s Jobs table/);
  assert.match(audit, /Read `\.agents\/docs\/pyramid\/references\/pass-gate\.md` and audit pass <N>\./, "the auditor's prompt is kept");
});

test("AC-453-1: WHEN the audit row is looked up THEN routing's Jobs table has it, so the pointer is not dangling", () => {
  assert.match(read(".agents/skills/routing/SKILL.md"), /^\| Pass-gate audit \(read-only, fresh\) \| .+ \|$/m);
});

/** A native alias. Built, never written out, so the kit's cite check (decision-ids.test.mjs) skips these fixtures. */
const d = (id) => ["decision", id].join(" ");
const finding = (kind, i, owner) => ({ kind, what: `${kind} ${i}`, where: `src/f${i}.ts`, fix: "fix it", owner, evidence: `RAW-EVIDENCE-${i} stack trace` });
const LINEAGE = {
  choices: {
    a: { aliases: [d("43"), d("3634-1")], owner: "CTO gate-cto", status: "active", predecessors: [] },
    b: { aliases: [d("7")], owner: "PM logs-pm", status: "unresolved", predecessors: [] },
  },
  unresolved: [{ alias: d("7"), reason: "it vanished and only content resembles it", candidates: [d("20-1"), d("20-2")] }],
  events: [{ kind: "changed", alias: d("3634-1"), id: "a", detail: "moved from docs/decisions.md#43; reworded" }],
};

test("AC-3634-4: WHEN a pass has more findings than fit THEN the combined summary stays under 40 lines with owners, gaps and omitted counts, and no raw evidence", () => {
  const findings = [
    ...Array.from({ length: 30 }, (_, i) => finding("shortcut", i, "build-pm")),
    ...Array.from({ length: 12 }, (_, i) => finding("drift", 100 + i, i % 2 ? "design-pm" : undefined)),
    ...Array.from({ length: 5 }, (_, i) => finding("gap", 200 + i, "cto")),
  ];
  const lines = passSummary({ findings, lineage: LINEAGE }).split("\n");
  assert.ok(lines.length < LIMIT, `${lines.length} lines`);
  assert.match(lines[0], /^Pass summary: 47 findings \(5 gap, 12 drift, 30 shortcut\); 1 decision changes, 1 unresolved$/);
  assert.deepEqual(lines.slice(1, 6).map((l) => l.slice(0, 6)), Array(5).fill("[gap] "), "every gap comes first");
  assert.ok(lines[6].startsWith(`[unresolved] ${d("7")}: `), lines[6]);
  assert.ok(lines[6].includes(`(candidates: ${d("20-1")}, ${d("20-2")}) · owner: PM logs-pm`), lines[6]);
  for (const l of lines.slice(1, -1)) assert.match(l, / · owner: \S/, "each line names its owner");
  const shown = lines.length - 2;
  const omitted = /^\+(\d+) omitted: (.+) · owners: (.+)$/.exec(lines.at(-1));
  assert.ok(omitted, "the last line counts what didn't fit");
  assert.equal(Number(omitted[1]) + shown, findings.length + 2, "nothing is dropped silently");
  assert.match(omitted[2], /shortcut/);
  assert.match(omitted[2], /lineage/);
  assert.match(omitted[3], /build-pm/);
  assert.doesNotMatch(lines.join("\n"), /RAW-EVIDENCE|stack trace/);
});

test("AC-3634-4: WHEN everything fits THEN the summary is the report plus its supplement, with no omitted line", () => {
  const lines = passSummary({ findings: [finding("gap", 1, "cto")], lineage: LINEAGE }).split("\n");
  assert.equal(lines.length, 4);
  assert.equal(lines[3], `[lineage] ${d("3634-1")}: moved from docs/decisions.md#43; reworded · owner: CTO gate-cto`);
  assert.ok(!lines.some((l) => l.startsWith("+")));
});

test("AC-3634-4: WHEN step 1 is read THEN it keeps the read-only audit under 40 lines and names the compact lineage option", () => {
  const audit = step(read(GATE), 1);
  assert.match(audit, /edit nothing/);
  assert.match(audit, /under 40 lines: `\[gap\|drift\|shortcut\]/);
  assert.match(audit, /`node cli\/src\/audit-lineage\.mjs \. --findings <findings\.json>`/);
  assert.match(audit, /read-only and under 40 lines in all/);
});

test("AC-453-3: WHEN idea step 9 is read THEN the plan does not wait on a yes when no ask is needed", () => {
  const idea = read(".agents/skills/idea/SKILL.md");
  const plan = (/^9\. \*\*Plan the build\.\*\*[\s\S]*?(?=^10\. )/m.exec(idea) ?? [""])[0];
  assert.match(plan, /After a yes, or when no ask is needed, plan on it/);
  assert.doesNotMatch(plan, /After a yes, plan on it/);
});
