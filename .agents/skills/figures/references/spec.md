# The spec

A spec is one JSON object. Every type has these fields. Any field not listed for its type is refused.

| Field | Required | What |
|---|---|---|
| `type` | yes | `flow`, `table`, `stack` or `bar` |
| `id` | yes | A lowercase letter, then lowercase letters, digits or `-`, up to 64 |
| `question` | yes | The one question the figure answers |
| `alt` | yes | The answer in a sentence or two, for alt text |
| `source` | yes | Where the facts come from |
| `title` | no | A heading for the figure |

Each type adds its own fields. Every item has an `id` of the same form, unique across the whole spec. A list holds at most 500 items.

| Type | Fields | Each item |
|---|---|---|
| `flow` | `start`: the first node's id; `nodes`; `edges` | node: `id`, `label`. edge: `id`, `from`, `to`, `label` (a verb) |
| `table` | `header`: a list of column names; `rows` | row: `id`, `cells`, as many as the header, text or numbers |
| `stack` | `layers`, top first | layer: `id`, `label`, `job` |
| `bar` | `unit` (optional); `bars` | bar: `id`, `label`, `value` (a finite number), `unit` (needed when the figure has none) |

`check-spec.mjs` prints one line per problem, as `<file>: <item> <id>: <problem>`, for example `fig.json: edge e2: unknown node "deploy"`. It finds unknown and missing fields, values of the wrong kind, duplicate IDs, edges to missing nodes, nodes no path reaches from `start`, rows with the wrong number of cells, and bars with no unit.

`equivalent.mjs` prints the text equivalent in Markdown:
- **flow:** an ordered list in reading order (from `start`, breadth first, edges in the order listed). Under each step, its edges as `- <label>: step <n>, <target>`.
- **table:** the same header and rows.
- **stack:** a table of each layer and its job, top first.
- **bar:** a table of label, value and unit.
