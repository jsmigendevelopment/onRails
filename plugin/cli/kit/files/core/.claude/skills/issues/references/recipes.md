# Recipes: names for the `Recipes:` line

Load at step 12, when the work needs a kit default library. Name its recipe; the builder loads `.agents/skills/stack-tanstack-start/references/tanstack/<name>.md`:

- a form: `form`
- a data grid: `table`
- a chart: `charts`
- rendered Markdown: `markdown`
- code highlighting: `highlight`
- a long list: `virtual`
- keyboard shortcuts: `hotkeys`
- TanStack Start route, URL-state and server-data work: `start`, `router`, `query`

Comma-separate: `Recipes: form, table`. Step 12's rules: recipes don't count toward the three skills; the first issue needing a library installs it (add `dependencies` to its `Skills:` line).
