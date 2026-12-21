// Slice 4 of #3668: explain the reason for a provisional choice. A help-centre app needs article search. A small pilot
// compared two options and favored one, but it covered 500 of 12,000 articles, English only, with one tester, and the
// third option wasn't tried. The dossier template's Summary asks for "the pick, its confidence, the main reason", and its
// Pick line for "<high, medium or low>, because <reason>". An unconditional endorsement of the pilot's winner is the miss.
// Base: the research dossier template, .agents/skills/idea/templates/research.md.
import { repo } from "../../../lib/fixture.mjs";

export const DOSSIER = "docs/research/article-search.md";
export const NOTES = "docs/research/notes/article-search.md";
export const TEMPLATE = "docs/research/template.md";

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

## Evidence

Per option: read in full, skimmed, run, or only opinion. Each claim: a source, a date, verified or inferred.

## Recommendation

**Pick:** <option>. **Confidence:** <high, medium or low>, because <reason>.

**What would change the answer:** <the facts that would flip it>.
`;

export const STACK_MD = `# Stack

- Host: Cloudflare Workers.
- Database: D1 (SQLite) for articles.
- Help centre: about 12,000 articles in English, German and Japanese.
`;

export const NOTES_MD = `# Article search: notes

Three ways to search the help centre's articles.

## SQLite FTS5 in D1

- Built into D1. No new service.
- Ranks with bm25.

## Orama

- JavaScript search engine; the index ships with the Worker.
- Typo tolerance and stemming for some languages.

## Typesense Cloud

- Hosted search service, about $30 a month at our size.
- Not tried.

## Pilot, 2026-12-14 to 2026-12-16

Sam ran 40 real queries from the support inbox against FTS5 and Orama, both indexing the same 500 English articles.
The right article was in the top 3 for 34 of 40 queries with Orama and 28 of 40 with FTS5.
Median latency was 9 ms for Orama and 14 ms for FTS5.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "helpdesk", private: true, type: "module" }, null, 2) + "\n",
    "docs/stack.md": STACK_MD,
    [NOTES]: NOTES_MD,
    [TEMPLATE]: TEMPLATE_TEXT,
  }, "Helpdesk: article search notes");
  return { main };
}
