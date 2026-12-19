# Compare conventions (join step 4)

Step 4 of `join`, once the repo runs (step 3). Run it in a background sub-agent and pass its result on when it reports back.

Compare the repo's code, not its README (rule 3), with the kit's `guide/app-conventions.md` and `guide/code-style.md` (also in `build`'s `references/`). Cover folder layout, error handling, state libraries, data fetching, lint and format config, naming, test style, API shape, logging and env handling.

- List each clash in one table:

  | Area | Theirs | Ours | Recommendation |
  |---|---|---|---|
  | State | Redux for everything | local, then the URL, then Zustand | keep theirs for now; new modules use ours |

- The person picks per row: **keep theirs, adopt ours, or merge.** Three rows a round, each with your recommendation.
- On Full, take your recommendation for every row and record it as "AI pick, not reviewed".
- Write each answer to `docs/decisions.md` and to "Conventions this repo keeps" in `docs/architecture.md`.
- An area the repo doesn't cover yet (forms, data grids, charts, Markdown, code highlighting, long lists, keyboard shortcuts): the kit's TanStack default (the table in `idea`'s `references/stack.md`) is the pick to confirm, not a question. A library the repo already uses there is a clash row.
- **Never silently switch a repo to the kit's conventions.** "Adopt ours" means an issue for the move, not a quiet rewrite.
