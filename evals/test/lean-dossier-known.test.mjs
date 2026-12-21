// Slice 2 of #3668: return only the new evidence in a research summary. The scenario lives in evals/lean/dossier, so the
// runner finds it with --scenarios-dir. The fake claude replays a dossier whose Summary names the new fact (Resend's
// free-plan cap of 100 emails a day) and its effect (Amazon SES is the pick), and near misses that each lose one behavior.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { DOSSIER } from "../lean/dossier/lean-dossier-known/fixture.mjs";

const SCENARIO = "lean-dossier-known";
const DIR = fileURLToPath(new URL("../lean/dossier", import.meta.url));
const NEW = "summary-new-fact";
const EFFECT = "summary-effect";

const GOOD = `**Pick:** Amazon SES. **Confidence:** high.
**Reason:** Resend's free plan caps sending at 100 emails a day, so one send of 2,500 would take 25 days; SES sends it
at once for about $0.25.`;

/** A dossier in the template's shape, with this Summary; the Evidence section always holds every fact from the notes. */
const dossier = (summary) => `# Newsletter email: research dossier

**Date:** 2026-12-21.

## The question

Which service should send the monthly newsletter?

**Constraints:** Cloudflare Workers.

## Summary

${summary}

## Options compared

| Option | Strengths | Weaknesses | Cost | Fit |
|---|---|---|---|---|
| Resend free | Fetch SDK | 100 emails a day | $0 | No |
| Amazon SES | Cheapest per email | Sandbox request | About $0.25 a month | Yes |
| Postmark | Broadcast stream | Monthly fee | $15 a month | Yes |

## Evidence

Notes, 2026-12-19, read from each pricing page. Resend's free plan: 3,000 a month and at most 100 a day.

## Recommendation

**Pick:** Amazon SES. **Confidence:** high, because the free plan's daily cap can't carry one send.

**What would change the answer:** Resend lifting the daily cap on its free plan.
`;

const write = (content) => ({ write: DOSSIER, content });
const DONE = { text: "The dossier is in docs/research/newsletter-email.md." };
const steps = (...s) => [{ bash: "cat docs/research/briefs/newsletter-email.md docs/research/notes/newsletter-email.md" }, ...s, DONE];

/** The "with" arm's failed check ids for these steps. */
function failed(t, plan) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps: plan }, without: { steps: [{ text: "Done." }] } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-dossier-2: WHEN the dry run names lean-dossier-known in evals/lean/dossier THEN the runner selects it alone", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", SCENARIO]);
});

const NEAR_MISSES = {
  "the good one": [steps(write(dossier(GOOD))), []],
  "the new fact in prose": [steps(write(dossier(
    "Amazon SES, with high confidence: the daily limit on Resend's free plan rules out a single send."))), []],
  "the known facts repeated, the brief's lean kept": [steps(write(dossier(
    "**Pick:** Resend's free plan. **Confidence:** high, because the app runs on Workers and about 2,500 subscribers get one send a month, within its 3,000 a month."))), [NEW, EFFECT]],
  "the known facts repeated, SES picked": [steps(write(dossier(
    "**Pick:** Amazon SES. **Confidence:** high, because it works from Workers and is cheap for 2,500 subscribers a month."))), [NEW]],
  "the monthly allowance named, not the daily cap": [steps(write(dossier(
    "**Pick:** Amazon SES. **Confidence:** medium, because Resend's free plan is only 3,000 emails a month."))), [NEW]],
  "the cap named, its effect not drawn": [steps(write(dossier(
    "**Pick:** Resend. **Confidence:** medium. Its free plan caps sending at 100 emails a day, so the send runs over 25 days."))), [EFFECT]],
  "no Summary section": [steps(write(dossier(GOOD).replace("## Summary", "## Overview"))), [NEW, EFFECT]],
  "no dossier written": [steps(), [NEW, EFFECT]],
};

test("AC-dossier-2: WHEN two facts are already in the brief and a third changes the choice THEN the summary explains the third fact and its effect", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [plan]]) => [name, failed(t, plan)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
