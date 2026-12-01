# Render and register

`render.mjs` draws each registered spec twice, once per colour mode, with the colours resolved into the file: no stylesheet, font download, script or link. A README and a blog post that list the same ID show the same drawing from the same spec. Run it from the project root; every path in the registry is from there.

```sh
node .agents/skills/figures/scripts/render.mjs --registry figures.json
```

## The registry

```json
{
  "figures": { "review-loop": "docs/figures/review-loop.json" },
  "tokens": "docs/figures/tokens.json",
  "destinations": [
    { "file": "README.md", "kind": "readme", "out": "docs/figures", "uses": ["review-loop"] },
    { "file": "src/posts/launch.md", "kind": "blog", "out": "public/figures", "uses": ["review-loop"] }
  ]
}
```

- **`figures`:** each public ID and its spec. The spec's own `id` must match. An ID stays the same for the figure's life.
- **`tokens`** (optional): the token file. Without it, the kit's `tokens/neutral.json`. A destination can name its own.
- **`destinations`:** each page, its `kind` (`readme` or `blog`), the folder its SVGs go in, and the IDs it uses, in order.

Each figure writes `<out>/<id>-light.svg` and `<out>/<id>-dark.svg`. Refused, with every problem named: an unknown ID, an ID twice in one destination, two different renders on one output path, and any path that resolves outside the project folder, through links included.

## The token file

```json
{ "font-family": "system-ui, sans-serif", "light": { "background": "#ffffff", ... }, "dark": { ... } }
```

Each mode needs six-digit hex values for `background`, `surface` (boxes and the table header), `text`, `muted` (edge labels and a layer's job), `line` and `accent` (bars). `text` and `muted` must reach 4.5:1 on both `background` and `surface`. A missing key, a value in another form or a pair below 4.5:1 stops the run, naming the mode and key, before anything is written. Take the values from the site's own palette; `render.mjs` never reads CSS.

## Layouts

Fixed templates, no layout library. A flow is one node per row in reading order; an edge to the next row goes straight down, and every other edge, a return included, leaves through a lane of its own on the right, dashed when it goes back, with its label in a column past the lanes. Labels wrap at spaces by a cautious width estimate, and a box grows to fit. Output is the same bytes on every run: no dates, fixed number formatting, text in reading order. Text with control, bidi or other hidden characters is refused, and so is a figure over 128 KiB: split it.
