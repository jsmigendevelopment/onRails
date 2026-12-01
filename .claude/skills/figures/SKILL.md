---
name: figures
description: Use when a post, README or page needs a diagram, chart or table figure ("draw a diagram of this", "add a flowchart", "chart these numbers", "make a figure for the README", "check this SVG") - picks the form by the reader's question, writes the figure as a JSON spec, checks its logic, prints a text equivalent, checks any SVG against a safe allow-list and checks the labels' wording.
---

# Figures

A figure starts as a small JSON spec: the question it answers, its nodes and labelled edges, or its rows and values with units, and its source. The drawing and the text equivalent both come from that spec, so they can't drift apart. The scripts are dependency-free Node and run from the project root.

## Steps

1. **Get the claim.** Take the passage, the reader and the reader's job from `writing-for-people` (its steps 1 and 3). Write the one question the figure answers, and the source for each fact in it.

   **Done when** the question is one sentence and every fact the figure will show has a source.

2. **Pick the form.** Match the reader's question to a form in `references/types.md`: a table to look up values, a flow for steps and branches, a stack for layers, a bar chart to compare amounts on one scale. If a sentence answers the question, write the sentence and stop here.

   **Done when** the form is named, with the row of `references/types.md` that picked it, or the sentence replaced the figure.

3. **Write and check the spec.** Write `<name>.json` in the format of `references/spec.md`. Trace every branch: each edge has a verb label, each node is reached from `start`, each value has a unit. Run `node .agents/skills/figures/scripts/check-spec.mjs <name>.json` and fix every line it prints. Then run `node .agents/skills/figures/scripts/equivalent.mjs <name>.json` and put its output beside the figure, under it or in a `<details>` block.

   **Done when** `check-spec.mjs` exits 0 and the text equivalent is in the page.

4. **Draw it.** List the spec in `figures.json` with the pages that use it (`references/host.md`), then run `node .agents/skills/figures/scripts/render.mjs --registry figures.json`. It writes a light and a dark SVG from the token file, checks each with `check-svg.mjs`, and prints the block to paste: a `<picture>` for a README, a `<figure>` for a blog post, each with the text equivalent after it. Paste it as printed and commit the SVGs with the page. A drawing the four layouts can't make is drawn by hand with only the elements and attributes under "The SVG rules" in `references/spec.md`, using the spec's labels word for word, a `<title>` and `<desc>` named by `aria-labelledby` and `aria-describedby`, and `data-background` behind the text.

   **Done when** the block is in the page and `render.mjs --registry figures.json --check` exits 0, or the hand drawing shows every node, edge label, row or value in the spec and nothing else.

5. **Check the SVG.** Run `node .agents/skills/figures/scripts/check-svg.mjs <name>.svg`. It refuses anything outside a closed list of flat elements and attributes: scripts, links, styles, animation, embedded files, entities and DOCTYPEs. It also checks the 128 KiB size limit, the title, unique IDs, shapes inside the `viewBox` and text contrast of at least 4.5:1. Fix the drawing. Keep the list as it is: a file that needs more gets an issue.

   **Done when** `check-svg.mjs` exits 0 on every SVG the reader will see.

6. **Check the words.** Run `node .agents/skills/writing-for-people/scripts/check-prose.mjs <name>.svg <page>.md` on the drawing and the page holding the text equivalent. It reads the SVG's `<title>`, `<desc>` and `<text>` labels. Fix each `block` finding in the spec first, then redraw and check again from step 3.

   **Done when** `check-prose.mjs` exits 0 and the spec, drawing and text equivalent use the same words.

7. **Get a fresh read.** Give a reviewer who hasn't seen your reasoning the question, the spec, the drawing and the text equivalent. They answer the question from the figure alone, then from the text equivalent alone. A figure in a pull request goes through `pr-review`; a public page also goes past `a11y`.

   **Done when** the reviewer answered the question correctly from each, and every finding is fixed or answered.

## References

Load a file only when its row fits.

| File | Load when |
|---|---|
| `references/types.md` | Picking the form, or splitting a figure that answers two questions. |
| `references/spec.md` | Writing a spec, reading a `check-spec.mjs` or `check-svg.mjs` message, or drawing an SVG by hand. |
| `references/host.md` | Registering a figure, writing a token file, pasting a block into a README or post, or reading a `render.mjs` message. |
