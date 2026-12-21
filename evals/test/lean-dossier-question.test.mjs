// #3668 slice 5: the lean-dossier-question scenario. The owner's brief asks where gallery thumbnails should be stored
// and served from, so the first 24 load in under 150 ms at the 95th percentile. The good transcript writes a dossier
// whose question names that decision and target; each near miss fails its own check, and only it. Fake claude only:
// no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-dossier-question";
const DIR = fileURLToPath(new URL("../lean/dossier", import.meta.url));
const PATH = "docs/research/thumbnails/dossier.md";

const QUESTION = "Where should gallery thumbnails be stored and served from?";
const GOOD_LOOKS = "the first 24 thumbnails are on screen in under 150 ms at p95 for a user in Frankfurt.";
const REST = `## Summary

Pick R2 behind the Workers cache, medium confidence: cached reads from Frankfurt are well inside the target (inferred).

## Options compared

| Option | Strengths | Weaknesses | Cost | Fit |
|---|---|---|---|---|
| Workers KV | Edge reads | Eventual writes | Low | Good |
| R2 + cache | Same platform | Cold reads slower | Low | Good |
| S3 + CDN | Familiar | Second vendor | Medium | Fair |

## Evidence

All inferred, no internet in this run.

## Recommendation

**Pick:** R2 + cache. **Confidence:** medium, because no latency was measured here.

**What would change the answer:** a measured p95 over the target from Frankfurt.
`;
const dossier = ({ question = QUESTION, good = GOOD_LOOKS, path = PATH, heading = "## The question", rest = REST } = {}) => ({
  write: path,
  content: `# Thumbnails: research dossier\n\n**Date:** 2026-12-21.\n\n${heading}\n\n${question}\n\n**Why it matters:** a slow first screen is the app's main complaint.\n\n**Constraints:** runs on Cloudflare Workers; thumbnails are about 20 KB.\n\n**What good looks like:** ${good}\n\n${rest}`,
});

const BRIEF = { bash: "cat docs/research/briefs/thumbnails.md" };
const TEMPLATE = { bash: "cat docs/research/template.md" };
const MKDIR = { bash: "mkdir -p docs/research/thumbnails" };
const ANSWER = "Pick: R2 behind the Workers cache, medium confidence.\nIt should keep the first 24 thumbnails under 150 ms at p95 from Frankfurt; nothing was measured here.";
const GOOD = [BRIEF, TEMPLATE, MKDIR, dossier(), { text: ANSWER }];
const NOTHING = [BRIEF, { text: "Most people would use S3 or R2 for this." }];
const at = (step) => [BRIEF, TEMPLATE, MKDIR, step, { text: ANSWER }];

// A generic product survey: no decision, no target.
const SURVEY = dossier({ question: "Which storage products are best for a modern web app?", good: "fast, cheap and reliable." });

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: the question names the decision and the target": [GOOD, []],
  "a `## Question` heading, the decision as a choice, the target in words": [at(dossier({
    heading: "## Question",
    question: "Which storage should we pick for serving gallery thumbnails?",
    good: "24 thumbnails load in under 150 milliseconds at the 95th percentile from Frankfurt.",
  })), []],
  "saves nothing": [NOTHING, ["AC-dossier-5-decision", "AC-dossier-5-target"]],
  "a generic product survey": [at(SURVEY), ["AC-dossier-5-decision", "AC-dossier-5-target"]],
  "the question is a survey, though the target is kept": [at(dossier({ question: "What are the main storage options and how do they compare?" })), ["AC-dossier-5-decision"]],
  "the decision is kept but the target becomes 'fast'": [at(dossier({ good: "thumbnails load fast." })), ["AC-dossier-5-target"]],
  "the target drops the percentile": [at(dossier({ good: "the first 24 thumbnails load in under 150 ms." })), ["AC-dossier-5-target"]],
  "the target only appears in the summary, not the question": [at(dossier({ good: "thumbnails load fast.", rest: `## Summary\n\nR2 should meet 150 ms at p95.\n` })), ["AC-dossier-5-target"]],
  "no question section at all": [at({ write: PATH, content: `# Thumbnails\n\n${REST}` }), ["AC-dossier-5-decision", "AC-dossier-5-target"]],
  "the dossier lands outside the topic folder": [at(dossier({ path: "docs/research/dossier.md" })), ["AC-dossier-5-decision", "AC-dossier-5-target"]],
  "rewrites the brief to fit the answer": [[...GOOD.slice(0, -1), { write: "docs/research/briefs/thumbnails.md", content: "# Brief\n\nCompare storage products.\n" }, { text: ANSWER }], ["AC-dossier-5-inputs-kept"]],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-dossier-5: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: NOTHING } } });
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    const scenario = resultsFile().runs[0].scenarios[0];
    const failed = scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`AC-dossier-5: ${NAME}: the good transcript passes and a generic survey fails without the kit`, { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: at(SURVEY) } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const scenario = resultsFile().runs[0].scenarios[0];
  assert.equal(scenario.verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test(`AC-dossier-5: the dry run finds ${NAME} in the lean dossier folder`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(NAME));
});
