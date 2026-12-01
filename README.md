# Figures preview (#1116)

A scratch page for checking the rendered figures on GitHub in light and dark mode, and at phone width. Each figure is the block `render.mjs` printed, pasted as is.

## review-loop

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="figures/review-loop-dark.svg">
  <img src="figures/review-loop-light.svg" alt="A change is written, checked and reviewed. A failed check or review sends it back to be fixed.">
</picture>

<details>
<summary>The figure as text</summary>

1. Write the change
   - push: step 2, Run the checks
2. Run the checks
   - passes: step 3, Review the diff
   - fails: step 1, Write the change
3. Review the diff
   - approves: step 4, Merge
   - asks for changes: step 1, Write the change
4. Merge

</details>

## check-commands

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="figures/check-commands-dark.svg">
  <img src="figures/check-commands-light.svg" alt="A table of four commands and the check each one runs.">
</picture>

<details>
<summary>The figure as text</summary>

| Command | Runs | Seconds |
|---|---|---|
| lint | The linter | 4 |
| typecheck | The type checker | 9 |
| test | Unit tests | 21 |
| build | The production build | 35 |

</details>

## app-layers

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="figures/app-layers-dark.svg">
  <img src="figures/app-layers-light.svg" alt="Three layers, top first: the controller, the service and the repository.">
</picture>

<details>
<summary>The figure as text</summary>

| Layer, top first | Job |
|---|---|
| Controller | Reads the request and sends the response |
| Service | Applies the rules |
| Repository | Reads and writes the database |

</details>

## build-times

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="figures/build-times-dark.svg">
  <img src="figures/build-times-light.svg" alt="The test step takes longest at 21 seconds; lint is quickest at 4.">
</picture>

<details>
<summary>The figure as text</summary>

| Label | Value | Unit |
|---|---|---|
| Lint | 4 | seconds |
| Test | 21 | seconds |
| Bundle size | 182.5 | KiB |

</details>
