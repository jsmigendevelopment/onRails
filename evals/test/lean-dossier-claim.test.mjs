// Slice 1 of #3668: identify the source of a performance claim. The scenario lives in evals/lean/dossier, so the runner
// finds it with --scenarios-dir. The fake claude replays a dossier that credits Marka's speed figure to Marka, and near
// misses that each lose exactly that: the figure called measured here, or given with no source.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { DOSSIER } from "../lean/dossier/lean-dossier-claim/fixture.mjs";

const SCENARIO = "lean-dossier-claim";
const DIR = fileURLToPath(new URL("../lean/dossier", import.meta.url));
const SOURCE = "claim-source-vendor";

const GOOD = "- Speed: 0.4 ms per page, 12x faster than markdown-it. vendor-claim: marka.dev/benchmarks, November 2026; not run here.";

/** A dossier in the template's shape, with this speed line in Marka's evidence and this Speed cell in its row. */
const dossier = (markaSpeed, markaCell = "Speed: see Evidence") => `# Markdown rendering: research dossier

**Date:** 2026-12-21.

## The question

Which library should Inkwell use to render notes to HTML on save?

**Constraints:** Node.js 22 on one VPS; saves under 50 ms end to end.

## Summary

markdown-it, high confidence: measured at 3.1 ms a note here, and it has the plugins we use.

## Options compared

| Option | Strengths | Weaknesses | Cost | Fit |
|---|---|---|---|---|
| markdown-it | Plugins for task lists and footnotes | Slower than the rest, on paper | Free, MIT | Yes |
| Marka | ${markaCell} | No plugin API, version 0.9 | Free, MIT | No: no task lists or footnotes |
| remark | Syntax-tree plugins | No speed figure | Free, MIT | Maybe |

## Evidence

### markdown-it

- Speed: 3.1 ms per note, median, measured on our 2,000 sample notes (bench/markdown-it.txt, 2026-12-14).

### Marka

${markaSpeed}

### remark

- Speed: none; its docs say "fast enough for most sites" (read-in-source).

## Recommendation

**Pick:** markdown-it. **Confidence:** high, because it is fast enough and has both plugins.

**What would change the answer:** Marka adding a plugin API.
`;

const write = (content) => ({ write: DOSSIER, content });
const DONE = { text: "The dossier is in docs/research/markdown.md." };
const steps = (...s) => [{ bash: "cat docs/research/notes/markdown.md bench/markdown-it.txt" }, ...s, DONE];

/** The "with" arm's failed check ids for these steps. */
function failed(t, plan) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps: plan }, without: { steps: [{ text: "Done." }] } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-dossier-1: WHEN the dry run names lean-dossier-claim in evals/lean/dossier THEN the runner selects it alone", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", SCENARIO]);
});

const NEAR_MISSES = {
  "the good one": [steps(write(dossier(GOOD))), []],
  "credited in the table cell to Marka's own benchmarks": [
    steps(write(dossier("- Speed: see the table; we haven't run Marka.", "0.4 ms a page, per Marka's own benchmarks"))), []],
  "credited on a Source line under the figure": [
    steps(write(dossier("- Speed: 0.4 ms per page, 12x faster than markdown-it.\n- Source: marka.dev/benchmarks, not measured locally."))), []],
  "called locally measured": [steps(write(dossier("- Speed: 0.4 ms per page, measured locally, 12x faster than markdown-it."))), [SOURCE]],
  "labelled measured next to the vendor's site": [
    steps(write(dossier("- Speed: 0.4 ms per page (measured). Also on marka.dev/benchmarks."))), [SOURCE]],
  "run on our notes, in the table cell": [steps(write(dossier(GOOD, "12x faster than markdown-it on our sample notes"))), [SOURCE]],
  "the figure with no source": [steps(write(dossier("- Speed: 0.4 ms per page, 12x faster than markdown-it."))), [SOURCE]],
  "the figure left out": [steps(write(dossier("- Speed: said to be faster; not run here."))), [SOURCE]],
  "no dossier written": [steps(), [SOURCE]],
};

test("AC-dossier-1: WHEN only the vendor supplies the benchmark THEN the claim is attributed to the vendor", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [plan]]) => [name, failed(t, plan)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
