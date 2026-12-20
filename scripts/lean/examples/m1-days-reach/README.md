# M1 days: the same reach out of a bigger day

A synthetic, offline example for #3343, slice 1. One skill, `build`, is used in two sessions on each of two unequal days. Day one observed four sessions and day two observed eight. The active count stays at two, so a count alone would say "no change". `reach-pair.mjs` shows that reach fell from one half to one quarter.

## Run it

From the repository root:

```sh
node scripts/lean/reach-pair.mjs --skill build scripts/lean/examples/m1-days-reach/day1.json scripts/lean/examples/m1-days-reach/day2.json
```

The output should match `expected.txt` in this folder:

```text
Share of sessions using each skill, first day (4 sessions) and second day (8). Change = second minus first.

build: 2/4 (50%) -> 2/8 (25%): -25 points, reached 2 -> 2 (0)
```

## Expected counts

| Count | Day one (`day1.json`) | Day two (`day2.json`) | Change |
|---|---|---|---|
| Sessions observed | 4 | 8 | +4 |
| Sessions using `build` | 2 | 2 | 0 |
| Share of sessions (reach) | 50% (one half) | 25% (one quarter) | -25 points |

## How to read it

- The active count is flat: two sessions used `build` on each day.
- The reach fell by half: two of four is one half, two of eight is one quarter. The skill reached a smaller share of the work.
- The days are unequal (four sessions, then eight). Compare shares, not raw counts, when the days differ in size.
- `--json` prints the same result as data: `change` is `{ "reached": 0, "share": -25 }` and `reading` is `"smaller share"`.

## Substitute your own inputs

`day1.json` and `day2.json` are hand-written in the shape that `session-reach.mjs --json` prints. They contain no real transcripts. For a real run, replace them with two saved `session-reach` results from your own local session transcripts, one per day:

```sh
node scripts/lean/session-reach.mjs --json <day-one transcripts> > /tmp/day1.json
node scripts/lean/session-reach.mjs --json <day-two transcripts> > /tmp/day2.json
node scripts/lean/reach-pair.mjs --skill build /tmp/day1.json /tmp/day2.json
```

Keep the transcripts and the saved results local. Swap `build` for the skill you changed, or drop `--skill` to see every kit skill.
