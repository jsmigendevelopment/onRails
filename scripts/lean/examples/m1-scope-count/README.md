# M1 example: one change outside scope, two paths outside

A synthetic, offline example for `scripts/lean/module-scope.mjs` (#3341, slice 1). No live data and no network: the
command reads one local JSON file.

## Run it

From the repository root:

```sh
node scripts/lean/module-scope.mjs --detail scripts/lean/examples/m1-scope-count/changes.json
```

Drop `--detail` for the count line alone, or add `--json` for the same counts as JSON. Compare the output with
`expected.txt` in this folder.

## The case

`changes.json` holds two synthetic pull requests. Both declare the same module, `src/cart`:

1. **#9101** changes two files, both under `src/cart/`.
2. **#9102** changes one file under `src/cart/` and two outside it: `src/checkout/pay.ts` and `src/api/order.ts`.

## Expected result

```
changes: 2 changes, 1 in scope, 1 out of scope (2 files), 0 unknown; 50% in scope
  #9102: src/checkout/pay.ts, src/api/order.ts
```

How to read it:

- **1 in scope:** every file #9101 changes sits inside `src/cart`.
- **1 out of scope:** #9102 touches files outside its declared module. A change counts once, however many files
  stray.
- **(2 files):** the paths outside the module, summed over all changes. Here both come from #9102, listed on the
  `--detail` line.
- **0 unknown:** both changes have a module list and a file list. A `null` for either makes that change unknown, never
  in or out.
- **50% in scope:** in-scope changes over known changes (1 of 2).

Shared hot spots such as `changelog.d/` fragments, `docs/decisions/` files and lockfiles never count as outside, so
adding one to #9102's files leaves every count the same.

## Use it on a real run

Replace `changes.json` with your own file of the same shape, built locally from merged pull requests:

```json
{ "changes": [ { "pr": 12, "modules": "src/cart, src/api" | ["src/cart"] | null, "files": ["path", "..."] | null } ] }
```

- `modules`: the issue's **Modules** field as written, or a list of module paths.
- `files`: the PR's changed file paths.
- `pr`: the PR number, shown only by `--detail`.

For two time windows use `{ "windows": { "before": [change], "after": [change] } }` instead of `changes`. Without
`--detail` the output holds counts only, so it can be shared without publishing logs.
