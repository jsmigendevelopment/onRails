# Render, register and paste

`render.mjs` draws each registered spec twice, once per colour mode, with the colours resolved into the file: no stylesheet, font download, script or link. A README and a blog post that list the same ID show the same drawing from the same spec. Run it from the project root; every path in the registry is from there.

```sh
node .agents/skills/figures/scripts/render.mjs --registry figures.json            # write the SVGs, print the blocks
node .agents/skills/figures/scripts/render.mjs --registry figures.json --check    # write nothing; fail on drift
```

## The registry

```json
{
  "figures": { "review-loop": "docs/figures/review-loop.json" },
  "tokens": "docs/figures/tokens.json",
  "destinations": [
    { "file": "README.md", "kind": "readme", "out": "docs/figures", "uses": ["review-loop"] },
    { "file": "src/posts/launch.md", "kind": "blog", "out": "public/figures", "base": "/figures", "uses": ["review-loop"] }
  ]
}
```

- **`figures`:** each public ID and its spec. The spec's own `id` must match. An ID stays the same for the figure's life.
- **`tokens`** (optional): the token file. Without it, the kit's `tokens/neutral.json`. A destination can name its own.
- **`destinations`:** each page, its `kind` (`readme` or `blog`), the folder its SVGs go in, and the IDs it uses, in order. A blog post can add `base`, the URL path its site serves that folder at.

Each figure writes `<out>/<id>-light.svg` and `<out>/<id>-dark.svg`. Refused, with every problem named: an unknown ID, an ID twice in one destination, two different renders on one output path, and any path that resolves outside the project folder, through links included.

## The token file

```json
{ "font-family": "Segoe UI, Arial, Helvetica, sans-serif", "light": { "background": "#ffffff", ... }, "dark": { ... } }
```

Each mode needs six-digit hex values for `background`, `surface` (boxes and the table header), `text`, `muted` (edge labels and a layer's job), `line` and `accent` (bars). `text` and `muted` must reach 4.5:1 on both `background` and `surface`; `line` and `accent` 3:1 on `background`. `font-family` names only fonts the width table in `scripts/widths.mjs` covers (Segoe UI, Arial, Helvetica, Liberation Sans, Arimo), then optionally `sans-serif`. A missing key, a value in another form, an unknown font or a pair below its ratio stops the run, naming the mode and key, before anything is written. Take the values from the site's own palette; `render.mjs` never reads CSS.

## The blocks

A README gets a `<picture>`: the dark SVG in a `source` for `prefers-color-scheme: dark`, the light one as the `img` with the spec's `alt`, paths relative to the README. A blog post gets a `<figure>` with both images, classed `figure-light` and `figure-dark` for the site's theme switch to show one, and a `<figcaption>` from the spec's `title` (or its `question`). `--blog-mode light` prints the light image only, classed `figure-themed`, for a site that styles one image per theme. Each block ends with the text equivalent from `equivalent.mjs` in a `<details>`. Paste the block as printed; to change a word, change the spec and render again.

## Staying in sync

Commit the SVGs with the page. `--check` renders in memory and compares bytes: a stale or missing SVG, or an SVG in an output folder that no registered figure writes, fails with its path. Output is the same bytes on every run: no dates, fixed number formatting, text in reading order. Keep `*.svg text eol=lf` in `.gitattributes` so a Windows checkout keeps the bytes. A new Node version with new Unicode data can change how emoji and rare scripts wrap; render again after an upgrade.

## Layouts

Fixed templates, no layout library. A flow is one node per row in reading order; an edge to the next row goes straight down, and every other edge, a return included, leaves through a lane of its own on the right, dashed when it goes back, with its label in a column past the lanes. Labels wrap at spaces by that width table, summed code point by code point, which is never narrower than those fonts or DejaVu Sans (the usual Linux `sans-serif`), regular or bold, and a box grows to fit. Text with control, bidi or other hidden characters is refused, and so is a figure over 128 KiB: split it.
