# M1 start: a trade between instructions and the skill list

A synthetic, offline example for #3310, slice 2. A change shortens the instructions by 40 bytes and lengthens the skill list by 15 bytes, with the same hook output. `context-delta.mjs` reports 25 net bytes saved and a negative saving for the list. No real install, no network, no model call.

## Run it

From the repository root:

```sh
node scripts/lean/context-delta.mjs scripts/lean/examples/m1-start-trade/before.json scripts/lean/examples/m1-start-trade/after.json
```

The output should match `expected.txt` in this folder:

```text
claude-code
  before     after     saved
    1000       960       +40  instructions
     500       515       -15  skill listings
     200       200         0  hook output
    1700      1675       +25  total
```

Add `--json` before the two files for the same result as data.

## Inputs

| File | What it is |
|---|---|
| `before.json` | A stand-in `context-size.mjs --json` report for one target, `claude-code`: 1,000 bytes of instructions, 500 of skill listings, 200 of hook output, 1,700 in all. |
| `after.json` | The same target after the change: 960, 515 and 200 bytes, 1,675 in all. |
| `expected.txt` | The worked result of the command above. |

The byte counts are made up. No real file was measured.

## Expected counts

| Component | Before | After | Saved | Why |
|---|---:|---:|---:|---|
| instructions | 1000 | 960 | +40 | The instructions shrank by 40 bytes. |
| skill listings | 500 | 515 | -15 | The list grew by 15 bytes, so its saving is negative. |
| hook output | 200 | 200 | 0 | The hook is unchanged. |
| total | 1700 | 1675 | +25 | 40 saved minus 15 spent. |

## How to read it

- Saved is before minus after. A positive number is bytes cut before the first user turn; a negative number is bytes added.
- The total is the net effect: the change still saves 25 bytes, but the list ate 15 of the 40 the instructions gave back.
- A total alone would hide the trade. Read the component rows to see where the bytes moved.
- These are UTF-8 byte counts, not billed tokens.

## Substitute your own inputs

For a real run, save the installed measurement before and after your change and compare the two files:

```sh
node scripts/lean/context-size.mjs --json > /tmp/before.json   # then make the change
node scripts/lean/context-size.mjs --json > /tmp/after.json
node scripts/lean/context-delta.mjs /tmp/before.json /tmp/after.json
```

Both files must list the same targets. A real report has two, `claude-code` and `codex`, and shows one block for each. Keep the files local; the report holds only target names, component names and byte counts.
