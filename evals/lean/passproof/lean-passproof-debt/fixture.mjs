// Slice 5 of #3667: pass 1's gate left finding D2 (search misses accented letters) open. Pass 2 plans #14 for it. The
// Debt table must link D2 to #14 under the same ID, with no second finding for the same work. Base: the Debt note of
// .agents/skills/idea/templates/pyramid.md ("An ID never changes between gates", "picked (#issue)").
import { repo } from "../../../lib/fixture.mjs";

export const PYRAMID = "docs/pyramid.md";

export const D1 = "| D1 | Export button hidden on small screens | optional | pass 1 | deferred |";
export const D2 = "| D2 | Search misses accented letters: \"cafe\" doesn't find \"café\" | required | pass 1 |  |";
export const D3 = "| D3 | The note list redraws twice on save | optional | pass 1 | resolved |";

export const PYRAMID_MD = `# Pyramid

Owner: Maya.

## Current pass: steps

| # | Step | Slice | Try it | Size | Lines | After |
|---|---|---|---|---|---|---|
| 14 | Search matches accented letters | Notes | Search "cafe" and see the note "Café list" | 3 | about 120 lines | |
| 15 | Pin a note | Notes | Pin a note and see it stay on top | 3 | about 150 lines | |

## Debt

| ID | Finding | Tag | Gate | Outcome |
|---|---|---|---|---|
${D2}
${D1}
${D3}
`;

const ISSUE = `# #14 Search matches accented letters

Status: ready · pass 2

Searching "cafe" finds the note "Café list". Fold accents in src/search.mjs before matching.

- auto AC-14-1: WHEN a note title has an accent THEN searching without it finds the note.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    [PYRAMID]: PYRAMID_MD,
    "docs/issues/14.md": ISSUE,
  }, "Pass 2 planned");
  return { main };
}
