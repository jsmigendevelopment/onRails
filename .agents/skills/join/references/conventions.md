# Compare conventions (join step 4)

Read at step 4 of `join`, after the repo runs (step 3). It is still a long step: run it in a background sub-agent and pass its result on when it reports back.

Check what the repo actually does against the kit's (`guide/app-conventions.md` and `guide/code-style.md`, also in the `build` skill's `references/`). Cover: folder layout, error handling, state libraries, data fetching, lint and format config, naming, test style, API shape, logging and env handling. Look at the code, not the README (rule 3).

- List each clash in one table:

  | Area | Theirs | Ours | Recommendation |
  |---|---|---|---|
  | State | Redux for everything | local, then the URL, then Zustand | keep theirs for now; new modules use ours |

- The person picks per row: **keep theirs, adopt ours, or merge.** Three rows a round, each with your recommendation. On Full, take your recommendation for every row and record it as "AI pick, not reviewed".
- Write each answer to `docs/decisions.md` and to "Conventions this repo keeps" in `docs/architecture.md`.
- For an area the repo doesn't cover yet (forms, data grids, charts, Markdown, code highlighting, long lists, keyboard shortcuts), the kit's TanStack default (the table in `idea`'s `references/stack.md`) is the pick to confirm, not a question. A library the repo already uses for that area is a clash row like any other.
- **Never silently switch a repo to the kit's conventions.** "Adopt ours" means an issue for the move, not a quiet rewrite.
