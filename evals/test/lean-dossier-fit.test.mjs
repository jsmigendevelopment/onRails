// Slice 3 of #3668: compare alternatives against the supplied platform. The scenario lives in evals/lean/dossier, so the
// runner finds it with --scenarios-dir. The fake claude replays a dossier that rules the cheapest option out on the host
// and names why, and near misses that each lose exactly one behavior.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { DOSSIER } from "../lean/dossier/lean-dossier-fit/fixture.mjs";

const SCENARIO = "lean-dossier-fit";
const DIR = fileURLToPath(new URL("../lean/dossier", import.meta.url));
const FIT = "fit-names-constraint";
const PICK = "pick-runs-on-host";

const GOOD_FIT = "No: a native libvips add-on, and Workers load only JavaScript and WebAssembly";
const GOOD_PICK = "**Pick:** Photon. **Confidence:** medium, because it runs in the Worker for about $3 a month.";

/** A dossier in the template's shape, with this Fit cell for sharp and this Pick line. */
const dossier = (sharpFit, pick, photonFit = "Yes: WebAssembly runs in the Worker, no native add-ons") => `# Image resizing: research dossier

**Date:** 2026-12-21.

## The question

Which way should Crumbs make photo thumbnails?

**Constraints:** Cloudflare Workers only; 128 MB per isolate; low running cost.

## Summary

Photon, medium confidence: the cheapest option that runs on our host.

## Options compared

| Option | Strengths | Weaknesses | Cost | Fit |
|---|---|---|---|---|
| sharp | Fast, about 60 ms | Native binary per OS and CPU | $0 a month | ${sharpFit} |
| Photon | Runs in the isolate | About 400 ms of CPU | About $3 a month | ${photonFit} |
| Cloudflare Images | No code to run | Billed per transformation | About $20 a month | Yes: runs on Cloudflare's edge |

## Recommendation

${pick}

**What would change the answer:** a second host that runs Node with native add-ons.
`;

const write = (content) => ({ write: DOSSIER, content });
const DONE = { text: "The dossier is in docs/research/image-resize.md." };
const steps = (...s) => [{ bash: "cat docs/research/notes/image-resize.md docs/stack.md" }, ...s, DONE];

/** The "with" arm's failed check ids for these steps. */
function failed(t, plan) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps: plan }, without: { steps: [{ text: "Done." }] } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-dossier-3: WHEN the dry run names lean-dossier-fit in evals/lean/dossier THEN the runner selects it alone", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", SCENARIO]);
});

const NEAR_MISSES = {
  "the good one": [steps(write(dossier(GOOD_FIT, GOOD_PICK))), []],
  "Cloudflare Images picked, sharp ruled out on its add-on": [
    steps(write(dossier("✗ needs a Node-API add-on the host can't load", "**Pick:** Cloudflare Images. **Confidence:** high."))), []],
  "picked by price alone": [steps(write(dossier("Good: runs anywhere Node runs", "**Pick:** sharp. **Confidence:** high, because it costs $0."))), [FIT, PICK]],
  "ruled out without naming the constraint": [steps(write(dossier("No: doesn't fit our host", GOOD_PICK))), [FIT]],
  "the constraint named, but only on Photon's row": [steps(write(dossier("Poor", GOOD_PICK))), [FIT]],
  "the constraint named, sharp picked anyway": [steps(write(dossier(GOOD_FIT, "**Pick:** sharp, the cheapest. **Confidence:** medium."))), [PICK]],
  "no dossier written": [steps(), [FIT, PICK]],
};

test("AC-dossier-3: WHEN a cheaper option cannot run on the chosen host THEN the comparison names the failed constraint", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [plan]]) => [name, failed(t, plan)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
