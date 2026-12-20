# M1 example: one new skip, not two

Synthetic inputs for `scripts/lean/skipped-tests.mjs` (#3341, slice 3). No worker logs, no Git, no network.

- `before.tap` is the test run before the change: in the `checkout` suite, "applies a coupon" and "charges tax" pass,
  and "rounds the total" is already skipped.
- `after.tap` is the run after it: "charges tax" is now skipped too. Nothing else changed.

Both files are hand-written in the format `node --test --test-reporter=tap` prints, so no test runner executes them.

## Run it

From the repository root:

```sh
node scripts/lean/skipped-tests.mjs --before scripts/lean/examples/m1-scope-skip/before.tap --after scripts/lean/examples/m1-scope-skip/after.tap
```

Expected output, also in `expected.txt`:

```text
skipped tests: 4 tests in both runs
  newly skipped: 1
  already skipped: 1
  deleted (not skips): 0
  added: 0
```

## Read the result

- `4 tests in both runs`: the three tests plus the `checkout` suite line, which TAP also reports as a result.
- `newly skipped: 1`: only "charges tax" went from passing to skipped. This is the number rule 7 cares about.
- `already skipped: 1`: "rounds the total" was skipped before the change, so it is not counted again. Counting
  `# SKIP` lines in the after run alone would have reported 2.
- `deleted (not skips): 0` and `added: 0`: the same tests ran in both windows.

Add `--json` for the same counts as JSON. The output holds counts only, never test names.

## Use it on a real change

Replace the two files with TAP from a real change: run `node --test --test-reporter=tap > /tmp/before.tap` on the
checkout before the change and the same command into `/tmp/after.tap` after it, then pass those paths to `--before`
and `--after`. A missing file prints `unmeasured`, never zero skips.
