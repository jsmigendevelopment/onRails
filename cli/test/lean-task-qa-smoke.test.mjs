import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

// #3090 slice 1: a smoke run on the test environment fails. The agent reads qa's SKILL.md "Smoke" mode, then
// references/smoke.md, for what to do and where to report. A shorter reference must keep every step, the
// test-environment-only boundary, the record that names the failed step, and both the pass and the fail branch.
const SOURCE = ".agents/skills/qa/references/smoke.md";
const COPY = ".claude/skills/qa/references/smoke.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const exists = (p) => existsSync(new URL(`../../${p}`, import.meta.url));
// The whole reference on 42d8d9313 and on aimain 0ba577c5, the base of this slice.
const BEFORE_BYTES = 1243;

const text = read(SOURCE);
const entry = read(".agents/skills/qa/SKILL.md");
const step = (n) => {
  const m = text.match(new RegExp(`^${n}\\. ([\\s\\S]*?)(?=^\\d+\\. |(?![\\s\\S]))`, "m"));
  assert.ok(m, `smoke.md keeps step ${n}`);
  return m[1];
};

test("AC-1913201-1: WHEN a test environment smoke run fails THEN the route reaches the reference and production stays excluded", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  // The route: the Smoke mode names the file and the boundary; the References row loads it for a smoke run only.
  assert.match(entry, /^\*\*Smoke\*\* \(after a merge\): open `references\/smoke\.md` and follow it step by step\./m);
  assert.match(entry, /Test only on the \*\*test environment\*\* \(the URL is in `AGENTS\.md`\), never production\./);
  assert.match(entry, /^\| `references\/smoke\.md` \| A smoke run: QA of a merged change on the test environment\. Never for a before-merge run\. \|$/m);
  // Alternate route: the coordinator's local mode briefs a fresh agent into qa's smoke mode, which lands on the same file.
  assert.match(read(".agents/skills/coordinate/references/local-mode.md"), /"\*\*Use the `qa` skill, smoke mode,\*\*"/);
  // Production stays excluded inside the reference too, as its first step.
  assert.equal(step(1).trim(), "Open the **test environment** (the URL is in `AGENTS.md`), never production.");
});

test("AC-1913201-1: WHEN the smoke run fails THEN the run, its record and the fail report keep every required branch and destination", () => {
  const run = step(2);
  assert.match(run, /^Run the main flow from `docs\/vision\.md`, plus the merged issue's `agent` checks, by hand as in `test-by-hand-as-the-user`\. Report each by ID\./);
  // The record names the failed step, so the bug report can point at it.
  for (const s of [
    "node .agents/skills/qa/scripts/showboat.mjs --plan <plan.json> --out ${TMPDIR:-/tmp}/showboat",
    "stops at and names the first failed step",
    "redacts secrets and private paths",
    "`rodney screenshot <file>` or `shot-scraper`",
    "then an `image` step",
    "`uvx showboat verify` replays it",
  ]) assert.ok(run.includes(s), `step 2 keeps: ${s}`);
  const report = step(3);
  // Both branches, pass before fail, and the fail branch on its own line so a failed run finds it directly.
  assert.match(report, /^Pass: tell the person "ready to try"\. Lead with the issue's try line/);
  assert.ok(report.includes('`node .claude/hooks/notify.mjs --level fyi --title "Ready to try: <issue title>" --message "<the try line>" --link <test URL>`'), "the pass branch keeps the FYI command");
  assert.match(report, /^ {3}Fail: open a bug issue with the steps, expected, actual, a screenshot, and the PR it came from\.$/m);
  assert.ok(report.indexOf("Pass:") < report.indexOf("Fail:"), "pass comes before fail");
  // No fourth step was lost or added while trimming.
  assert.ok(!/^4\. /m.test(text), "smoke.md has exactly three steps");
});

test("AC-1913201-1: WHEN the reference is trimmed THEN every destination resolves and the reading is smaller", () => {
  for (const p of [
    ".agents/skills/qa/scripts/showboat.mjs",
    ".claude/hooks/notify.mjs",
    ".agents/skills/test-by-hand-as-the-user/SKILL.md",
    "AGENTS.md",
  ]) assert.ok(exists(p), `${p} exists`);
  assert.match(read("AGENTS.md"), /Test URL/, "AGENTS.md still names the Test URL");
  // The load condition now lives only in the entry's References row and step 1, not a second time in the reference.
  assert.ok(!text.includes("a before-merge run never loads this file"), "the reference does not restate the References row");
  const after = Buffer.byteLength(text, "utf8");
  assert.ok(after < BEFORE_BYTES, `smoke.md is ${after} B, under ${BEFORE_BYTES} B`);
});
