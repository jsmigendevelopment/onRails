# The spec and the SVG rules

## The spec

A spec is one JSON object. Every type has these fields. Any field not listed for its type is refused.

| Field | Required | What |
|---|---|---|
| `type` | yes | `flow`, `table`, `stack` or `bar` |
| `id` | yes | A lowercase letter, then lowercase letters, digits or `-`, up to 64 |
| `question` | yes | The one question the figure answers |
| `alt` | yes | The answer in a sentence or two, for alt text |
| `source` | yes | Where the facts come from |
| `title` | no | A heading for the figure |

Each type adds its own fields. Every item has an `id` of the same form, unique across the whole spec. A list holds at most 500 items; a longer one is refused with one line before any item is read. A key written twice in one object is refused, since JSON keeps only the last.

| Type | Fields | Each item |
|---|---|---|
| `flow` | `start`: the first node's id; `nodes`; `edges` | node: `id`, `label`. edge: `id`, `from`, `to`, `label` (a verb) |
| `table` | `header`: a list of column names; `rows` | row: `id`, `cells`, as many as the header, text or numbers |
| `stack` | `layers`, top first | layer: `id`, `label`, `job` |
| `bar` | `unit` (optional); `bars` | bar: `id`, `label`, `value` (a finite number), `unit` (needed when the figure has none) |

`check-spec.mjs` prints one line per problem, as `<file>: <item> <id>: <problem>`, for example `fig.json: edge e2: unknown node "deploy"`. It finds unknown and missing fields, values of the wrong kind, duplicate IDs, edges to missing nodes, nodes no path reaches from `start`, rows with the wrong number of cells, bars with no unit, and a `bar` figure whose bars use more than one unit.

`equivalent.mjs` prints the text equivalent in Markdown:
- **flow:** an ordered list in reading order (from `start`, breadth first, edges in the order listed). Under each step, its edges as `- <label>: step <n>, <target>`.
- **table:** the same header and rows.
- **stack:** a table of each layer and its job, top first.
- **bar:** a table of label, value and unit.

## The SVG rules

`check-svg.mjs` reads the file as text. It never fetches a URL or resolves an entity. Anything not on these lists is refused.

- **Elements:** `svg` (only as the root), `title`, `desc`, `g`, `rect`, `line`, `polyline`, `polygon`, `circle`, `path`, `text`. `title`, `desc` and `text` hold text only.
- **Any element:** `id`. Paint on `svg`, `g`, shapes and `text`: `fill` and `stroke` (`#rgb`, `#rrggbb` or `none`), `stroke-width`, `stroke-dasharray`, `stroke-linecap`, `stroke-linejoin`. Fonts on `svg`, `g` and `text`: `font-family`, `font-size`, `font-weight`, `text-anchor`.
- **The root:** `xmlns`, `viewBox`, `width`, `height`, `role="img"`, `aria-labelledby`, `aria-describedby`.
- **Lengths** (geometry, `width`, `height`, `stroke-width`, `font-size`): a number, with `px` or no unit. Anything else refuses the file.
- **Shapes:** their geometry only (`x`, `y`, `width`, `height`, `rx`, `ry`, `cx`, `cy`, `r`, `x1` to `y2`, `points`, `d`). Path data uses `M L H V C S Q T Z`. Draw an arc as a `circle`, or a `rect` with `rx`.
- **`data-background`** on `svg`, `g` or `text`: the colour behind the text, for the contrast check. The nearest one up the tree counts.
- **Text:** the five XML entities (`&amp;`, `&lt;`, `&gt;`, `&quot;`, `&apos;`) and numeric references. No comments, CDATA, DOCTYPE or processing instructions.
- **The file:** UTF-8 with no byte-order mark, at most 128 KiB. A non-empty `<title>` that `aria-labelledby` names. Unique IDs. Every shape and text anchor inside the `viewBox`, strokes included: half the stroke width, 4 times that at a miter join (the default join) on a polyline, polygon or path, and the square root of 2 times that for a square cap. Path bounds include the reflected control points of `S` and `T`. Text fill, and any stroke on text, at 4.5:1 or more against the declared background.

Problems print as `<file>:<line> <element>: <problem>`. After 100 problems it stops and says so. A shape or attribute the renderer needs that isn't here gets an issue that extends the list, its value check and its tests together.
