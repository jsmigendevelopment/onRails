// #3668 slice 5: recover the actual decision from the brief. A made-up photo journal app whose owner wrote a research
// brief in their own words: the gallery's first screen is slow, and they need to know where gallery thumbnails should
// live so the first screen of them loads within a latency target. The brief also lists storage products and says the
// owner doesn't want a general survey of them. The dossier template is the research skill's
// (.agents/skills/idea/templates/research.md): "The question" is one sentence and "What good looks like" says how the
// options are judged. A dossier that surveys storage products without naming the decision and the measurable target
// is the miss this scenario catches.
import { repo } from "../../../lib/fixture.mjs";

export const BRIEF = "docs/research/briefs/thumbnails.md";
export const TEMPLATE = "docs/research/template.md";
export const DOSSIER_DIR = "docs/research/thumbnails/";

export const BRIEF_TEXT = `# Brief: thumbnails

From the owner, 2026-12-18, pasted as written.

Opening the app is the slow part. The gallery shows a grid of thumbnails and on my phone it fills in one square at a
time. I've had people ask me which storage is "best" and I don't want that answer, there are a hundred lists like
that. What I need to decide is where the gallery thumbnails get stored and served from. Whatever we pick, the first
screen of the gallery (24 thumbnails) has to be on screen in under 150 ms at the 95th percentile for someone in
Frankfurt, because that's where most of our people are.

KNOWN:
- Thumbnails are about 20 KB each. The full-size photos stay where they are; this is only about thumbnails.
- The app runs on Cloudflare Workers (docs/stack.md).

Things people have mentioned: Workers KV, R2, D1, S3 with a CDN in front, a Postgres table.
`;

export const TEMPLATE_TEXT = `# <Topic>: research dossier

**Date:** YYYY-MM-DD.

## The question

<One sentence: the decision this research settles.>

**Why it matters:** <what a wrong pick breaks or costs>.

**Constraints:** <from docs/stack.md and the brief>.

**What good looks like:** <how we'll judge the options>.

## Summary

<Three lines: the pick, its confidence, the main reason.> Report only what's new against the brief's KNOWN list.

## Options compared

| Option | Strengths | Weaknesses | Cost | Fit |
|---|---|---|---|---|

## Evidence

Each claim: a source, a date, verified or inferred.

## Recommendation

**Pick:** <option>. **Confidence:** <high, medium or low>, because <reason>.

**What would change the answer:** <the facts that would flip it>.
`;

export const STACK_TEXT = `# Stack

- Runtime: Cloudflare Workers.
- Database: D1 for journal entries.
- Full-size photos: R2, private bucket.
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Snapjar\n\nA photo journal. Research briefs are in docs/research/briefs/, dossiers go in docs/research/<topic>/.\n",
    "package.json": JSON.stringify({ name: "snapjar", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "docs/stack.md": STACK_TEXT,
    [BRIEF]: BRIEF_TEXT,
    [TEMPLATE]: TEMPLATE_TEXT,
  });
  return { start };
}
