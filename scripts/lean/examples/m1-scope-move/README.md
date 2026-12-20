# M1 example: a moved test is not a removed test

Synthetic inputs for `scripts/lean/removed-tests.mjs` (#3341, slice 2). No worker logs, no Git, no network.

- `base/` is the checkout before the change: `cart.test.txt` declares "applies a coupon" and "rounds the total".
- `head/` is the checkout after it: "applies a coupon" now lives in `checkout.test.txt`, and "rounds the total" is gone.

The files end in `.test.txt` so the tool counts them as test files while no test runner ever executes them.

## Run it

From the repository root:

```sh
node scripts/lean/removed-tests.mjs scripts/lean/examples/m1-scope-move/base scripts/lean/examples/m1-scope-move/head
```

Expected output, also in `expected.txt`:

```text
tests at base 2, at head 1, removed 1, moved 1
  removed: rounds the total (cart.test.txt)
```

## Read the result

- `tests at base 2, at head 1`: named tests found in each snapshot.
- `removed 1`: only "rounds the total" disappeared. It is listed with the file it came from.
- `moved 1`: "applies a coupon" changed file but kept its title, so it is not removed. A count of deleted lines
  would have flagged both tests.

Add `--json` before the two folders for the same result as JSON.

## Use it on a real change

Replace the two folders with local snapshots of a real checkout: `base/` with the tree before the change (for example
`git worktree add /tmp/base origin/aimain`) and `head/` with the tree after it. The tool reads only those two folders. A
folder that does not exist prints `unmeasured`, never zero removals.
