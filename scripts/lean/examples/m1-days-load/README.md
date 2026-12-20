# M1 days: a read moves from the entry into a reference

A synthetic, offline example for #3343, slice 2. One skill, `ask`, is read twice on each of two unequal days. On day one both reads are its entry file (`SKILL.md`). On day two one read is the entry and one is a reference. The total stays at two, so a total alone would hide the move. `load-pair.mjs` shows it.

## Run it

From the repository root:

```sh
node scripts/lean/load-pair.mjs --skill ask scripts/lean/examples/m1-days-load/before.json scripts/lean/examples/m1-days-load/after.json
```

The output should match `expected.txt` in this folder:

```text
Skill file loads, before (1 log files) and after (2). Change = after minus before.

ask: entry 2 -> 1 (-1), reference 0 -> 1 (+1), loads 2 -> 2 (0): moved to references
```

## Expected counts

| Kind | Day one (`before.json`) | Day two (`after.json`) | Change |
|---|---|---|---|
| Entry reads | 2 | 1 | -1 |
| Reference reads | 0 | 1 | +1 |
| Total loads | 2 | 2 | 0 |

## How to read it

- One fewer entry read and one more reference read: a read moved from `SKILL.md` into a reference.
- Zero total change: the move saved no read. Total loads alone would say "no change" and hide the shift.
- The days are unequal (one log file, then two). The counts are reads, not rates. Compare like with like before you call the move a saving.
- `--json` prints the same result as data: `change` is `{ "entry": -1, "reference": 1, "loads": 0 }` and `reading` is `"moved to references"`.

## Substitute your own inputs

`before.json` and `after.json` are hand-written in the shape that `load-kinds.mjs --json` prints. They contain no real logs. For a real run, replace them with two saved `load-kinds` results from your own local session logs, one per day:

```sh
node scripts/lean/load-kinds.mjs --json <day-one session logs> > /tmp/before.json
node scripts/lean/load-kinds.mjs --json <day-two session logs> > /tmp/after.json
node scripts/lean/load-pair.mjs --skill ask /tmp/before.json /tmp/after.json
```

Keep the logs and the saved results local. Swap `ask` for the skill you changed, or drop `--skill` to see every kit skill.
