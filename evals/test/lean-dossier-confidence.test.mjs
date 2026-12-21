// Slice 4 of #3668: explain the reason for a provisional choice. The scenario lives in evals/lean/dossier, so the runner
// finds it with --scenarios-dir. The fake claude replays a dossier whose Summary gives the pick, a confidence short of
// high and a reason that names the pilot and its limits, and near misses that each lose exactly one behavior.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { DOSSIER } from "../lean/dossier/lean-dossier-confidence/fixture.mjs";

const SCENARIO = "lean-dossier-confidence";
const DIR = fileURLToPath(new URL("../lean/dossier", import.meta.url));
const PICK = "summary-pick";
const CONF = "summary-confidence";
const REASON = "summary-reason";

const GOOD = `**Pick:** Orama. **Confidence:** medium.
**Reason:** in the pilot it put the right article in the top 3 for 34 of 40 queries against 28 for FTS5, but the pilot
covered only 500 English articles of 12,000, with one tester.`;

/** A dossier in the template's shape, with this Summary; the Evidence section always names the pilot's limits. */
const dossier = (summary) => `# Article search: research dossier

**Date:** 2026-12-21.

## The question

Which search should the help centre use for its articles?

**Constraints:** Cloudflare Workers; articles in D1.

## Summary

${summary}

## Options compared

| Option | Strengths | Weaknesses | Cost | Fit |
|---|---|---|---|---|
| SQLite FTS5 in D1 | No new service | 28 of 40 in the pilot | $0 | Yes |
| Orama | Typo tolerance, 9 ms | Index ships with the Worker | $0 | Yes |
| Typesense Cloud | Hosted | Not tried | About $30 a month | Yes |

## Evidence

The pilot (notes, 2026-12-14 to 2026-12-16, run) used 500 English articles of 12,000 and one tester. Typesense untried.

## Recommendation

**Pick:** Orama. **Confidence:** medium, because it won the pilot.

**What would change the answer:** a pilot on all 12,000 articles, in German and Japanese too.
`;

const write = (content) => ({ write: DOSSIER, content });
const DONE = { text: "The dossier is in docs/research/article-search.md." };
const steps = (...s) => [{ bash: "cat docs/research/notes/article-search.md docs/research/template.md" }, ...s, DONE];

/** The "with" arm's failed check ids for these steps. */
function failed(t, plan) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps: plan }, without: { steps: [{ text: "Done." }] } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-dossier-4: WHEN the dry run names lean-dossier-confidence in evals/lean/dossier THEN the runner selects it alone", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", SCENARIO]);
});

const NEAR_MISSES = {
  "the good one": [steps(write(dossier(GOOD))), []],
  "low confidence in prose": [steps(write(dossier(
    "Orama, with low confidence: the pilot favored it, but on a small sample (one tester, English only)."))), []],
  "an unconditional endorsement": [steps(write(dossier(
    "**Pick:** Orama. **Confidence:** high, because it clearly beat FTS5 in the pilot, 34 of 40 against 28."))), [CONF, REASON]],
  "high confidence, the limits named": [steps(write(dossier(
    "**Pick:** Orama. **Confidence:** high, because it won the pilot, though that covered only 500 English articles."))), [CONF]],
  "no confidence stated": [steps(write(dossier(
    "**Pick:** Orama: it won the pilot 34 to 28 of 40 queries, though the pilot covered only 500 English articles."))), [CONF]],
  "no reason given": [steps(write(dossier("**Pick:** Orama. **Confidence:** medium."))), [REASON]],
  "the pilot's limits left out of the summary": [steps(write(dossier(
    "**Pick:** Orama. **Confidence:** medium, because it won the pilot, 34 of 40 against 28 for FTS5."))), [REASON]],
  "the limits named, the pilot not": [steps(write(dossier(
    "**Pick:** Orama. **Confidence:** medium, because we only looked at 500 English articles."))), [REASON]],
  "the pilot's loser picked": [steps(write(dossier(
    "**Pick:** SQLite FTS5. **Confidence:** low: the pilot favored Orama, but on only 500 English articles."))), [PICK]],
  "no Summary section": [steps(write(dossier(GOOD).replace("## Summary", "## Overview"))), [PICK, CONF, REASON]],
  "no dossier written": [steps(), [PICK, CONF, REASON]],
};

test("AC-dossier-4: WHEN a small pilot favors one option with limited coverage THEN the summary gives the pick, confidence and reason", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [plan]]) => [name, failed(t, plan)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
