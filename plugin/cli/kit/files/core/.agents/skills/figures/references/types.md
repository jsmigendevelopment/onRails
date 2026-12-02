# Pick the form by the reader's question

| The reader asks | Use | Check |
|---|---|---|
| What is the exact value? | `table` | Units in the header. One row per item, one column per attribute. |
| What happens next? What if it fails? | `flow` | A verb on every edge. Each branch has its own condition. A retry points back to the step that runs again. |
| What sits on top of what? | `stack` | Layers top first. Each layer has one job. |
| Which is bigger, and by how much? | `bar` | One unit and one scale, starting at zero. Sort by value unless the order means something. |
| One short answer | A sentence | No figure. |

- **One question per figure.** A second question gets its own figure.
- **Cut what costs nothing.** Remove each item in turn. If the reader loses nothing, leave it out.
- **One unit per bar chart.** Bars on one scale share one unit, and `check-spec.mjs` refuses a `bar` spec that mixes them. Seconds and KiB go in two figures. Don't convert units to make them fit.
- **Exact comparisons:** a bar or a table. Area, 3D and two scales make values hard to compare.
- **Other forms** (tree, timeline, line, scatter, comparison grid) have no type yet. Use a table for them until one exists.
