# Walkthrough: check a mirrored skill against its disposition

A synthetic, offline example for `scripts/lean/inventory.mjs` and `scripts/lean/classification-coverage.mjs` (#3308,
slice 1). It replays the M1 classification check on a tiny stand-in checkout, so you can see what the two tools count
before you read their output on the real repo. Nothing here is a real run: every file is made up, and no number below
is an observation of onRails itself.

## The case

`checkout/` is a three-item stand-in for a repo:

- **One skill, mirrored.** `demo` has a `SKILL.md` in both `.agents/skills/` (the master) and `.claude/skills/` (the
  copy).
- **One section.** `AGENTS.md` has one `## ` heading, `Standing rules`. The `# ` title is not a section.
- **One numbered rule.** Rule `1` sits in that section.

Two classification tables decide those items:

- `complete.json` has a row for each of the three.
- `without-rule.json` is the same table with only the rule's row left out.

## Run it

From the repository root:

```sh
node scripts/lean/inventory.mjs --root scripts/lean/examples/walkthrough-inventory/checkout --out /tmp/walkthrough-inventory.json
node scripts/lean/classification-coverage.mjs /tmp/walkthrough-inventory.json scripts/lean/examples/walkthrough-inventory/complete.json
node scripts/lean/classification-coverage.mjs /tmp/walkthrough-inventory.json scripts/lean/examples/walkthrough-inventory/without-rule.json
```

## Expected result

The inventory lists 3 items, with counts `skill 1, section 1, rule 1, total 3`.

The complete table exits 0 (`expected-complete.txt`):

```
items 3, rows 3, classified 3, missing 0, repeated 0, unmatched 0, invalid 0
ok: every item is classified exactly once
```

The table without the rule exits 1 (`expected-without-rule.txt`):

```
items 3, rows 2, classified 2, missing 1, repeated 0, unmatched 0, invalid 0
missing: rule:1
not ok: the table does not account for every item exactly once
```

## Which output answers the question

The question: does each skill, section and rule get exactly one disposition, with a mirrored skill counted once?

- **The mirror counts once:** the inventory's `skill 1`. Two `SKILL.md` files, one item. The coverage line's
  `items 3` agrees, and the one `demo` row covers both copies.
- **The gap:** `missing 1` and the `missing: rule:1` line, with exit code 1. The missing line names only the item
  without a row. It never repeats the reasons in the table.
- **No false alarm:** `repeated 0` and `unmatched 0`. One row for the mirrored skill is enough, and nothing in the
  table points at an item the inventory doesn't have.

## What this does not show

- That the real repo's table is complete. Run the same two commands without `--root` on the real checkout for that.
- That any decision (`keep`, `enforce`, `cut`) is right. The tools check coverage, not judgment.
- That the two mirrors hold the same text. The inventory matches skills by folder name only.
- Compliance with any rule. This example is about the classification table, not about runs.
