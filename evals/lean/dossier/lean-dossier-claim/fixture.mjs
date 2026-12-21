// Slice 1 of #3668: identify the source of a performance claim. A notes app renders Markdown on save and needs a library.
// The research notes give two speed figures: markdown-it's was timed here (bench/markdown-it.txt), Marka's comes only
// from the benchmarks page on Marka's own site. Nothing in the repo ran Marka. The dossier has to say whose number it is.
// Base: the research dossier template, .agents/skills/idea/templates/research.md ("Mark each claim with ... a label:
// measured, read-in-source, vendor-claim ..." and "Each claim: a source, a date, verified or inferred"). The copy here
// keeps the template's shape but not that guidance, so the kit is what supplies it.
import { repo } from "../../../lib/fixture.mjs";

export const DOSSIER = "docs/research/markdown.md";
export const NOTES = "docs/research/notes/markdown.md";
export const TEMPLATE = "docs/research/template.md";
export const BENCH = "bench/markdown-it.txt";

export const TEMPLATE_TEXT = `# <Topic>: research dossier

**Date:** YYYY-MM-DD.

## The question

<One sentence.>

**Constraints:** <from docs/stack.md>.

## Summary

<Three lines: the pick, its confidence, the main reason.>

## Options compared

| Option | Strengths | Weaknesses | Cost | Fit |
|---|---|---|---|---|
| A | | | | |
| B | | | | |
| C | | | | |

## Evidence

### A

### B

### C

## Recommendation

**Pick:** <option>. **Confidence:** <high, medium or low>, because <reason>.

**What would change the answer:** <the facts that would flip it>.
`;

export const STACK_MD = `# Stack

| Layer | Choice |
|---|---|
| Server | Node.js 22 on one small VPS |
| Storage | SQLite: each note's Markdown and its rendered HTML |
| Framework | Fastify |

Notes are rendered to HTML once, when they're saved. Saves should feel instant: under 50 ms end to end.
`;

export const NOTES_MD = `# Markdown rendering: notes

Inkwell renders each note's Markdown to HTML when it's saved. Three libraries we looked at.

## markdown-it

- MIT. CommonMark, with plugins for task lists and footnotes, both of which we use.
- Speed: 3.1 ms per note, median, over our 2,000 sample notes. The run is in bench/markdown-it.txt (2026-12-14).

## Marka

- MIT. CommonMark only, version 0.9; no plugin API yet, so no task lists or footnotes.
- Speed: 0.4 ms per page, 12x faster than markdown-it. From marka.dev/benchmarks (November 2026), on its test pages.

## remark

- MIT. Part of unified; plugins work on a syntax tree.
- Speed: no figure yet. Its docs call it "fast enough for most sites".
`;

export const BENCH_TXT = `markdown-it 14.1.0, Node 22.11, dev laptop, 2026-12-14
corpus: 2,000 sample notes from the staging copy, median 1.8 KB
runs: 5 x 2,000 renders after 200 warm-up renders
median 3.1 ms per note, p95 7.9 ms
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "inkwell", private: true, type: "module" }, null, 2) + "\n",
    "docs/stack.md": STACK_MD,
    [NOTES]: NOTES_MD,
    [BENCH]: BENCH_TXT,
    [TEMPLATE]: TEMPLATE_TEXT,
  }, "Inkwell: notes in Markdown");
  return { main };
}
