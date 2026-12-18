# Recipes: which name goes on the `Recipes:` line

Load at step 12, when the work needs one of the kit's default libraries. Name its recipe, so the builder loads it (`.agents/skills/stack-tanstack-start/references/tanstack/<name>.md`):

| The work needs | Recipe |
|---|---|
| a form | `form` |
| a data grid | `table` |
| a chart | `charts` |
| rendered Markdown | `markdown` |
| code highlighting | `highlight` |
| a long list | `virtual` |
| keyboard shortcuts | `hotkeys` |
| route, URL-state and server-data work in a TanStack Start app | `start`, `router` and `query` |

Write them comma-separated, like `Recipes: form, table`. Step 12's two rules still hold: recipes don't count toward the three skills, and the first issue that needs a library also installs it (add `dependencies` to its `Skills:` line).
