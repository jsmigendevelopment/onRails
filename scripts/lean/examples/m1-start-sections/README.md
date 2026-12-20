# M1 example: where a target's instruction bytes go

Synthetic inputs for #3310 slice 3 (AC-3310-3). They are not measured sessions and not release evidence. No model
calls and no network: the command reads two small local files.

The case: a tiny root whose `AGENTS.md` has a preamble line and two `## ` headings, and whose `CLAUDE.md` wraps an
`@AGENTS.md` import in one extra line. `scripts/lean/section-bytes.mjs` splits each target's expanded instructions
into the preamble, one row per heading and, for Claude Code, the import wrapper. The rows add up to the
`instructions` count that `scripts/lean/context-size.mjs` reports for the same root.

## Run it

From the repository root:

```sh
node scripts/lean/section-bytes.mjs --root scripts/lean/examples/m1-start-sections/root
```

Compare the output with `expected.txt` in this folder. Add `--json` for the same rows as JSON.

The total to reconcile against:

```sh
node scripts/lean/context-size.mjs --root scripts/lean/examples/m1-start-sections/root
```

## Files

| File | What it holds |
|---|---|
| `root/AGENTS.md` | The shared root: a 30-byte preamble line, `## First` (19 bytes) and `## Second` (26 bytes). 75 bytes. |
| `root/CLAUDE.md` | Claude Code's file: one line of its own, then `@AGENTS.md`. 37 bytes on disk. |
| `expected.txt` | The `section-bytes.mjs` output for `root/`. |

All the text is plain ASCII, so one character is one byte.

## Expected result

| Row | claude-code | codex |
|---|---|---|
| preamble (before the first heading) | 30 | 30 |
| `## First` | 19 | 19 |
| `## Second` | 26 | 26 |
| import wrapper | 27 | none |
| total = context-size `instructions` | 102 | 75 |

How to read it:

- **Each heading row** runs from its `## ` line up to the next heading, newlines included. The preamble is everything
  before the first heading.
- **Codex** loads `AGENTS.md` itself, so its three rows are the whole file: 30 + 19 + 26 = 75.
- **Claude Code** loads `CLAUDE.md` with the import expanded in place: the same three rows, plus a 27-byte wrapper.
  The wrapper is the 26-byte line before the import and the 1-byte newline left after it, where the `@AGENTS.md` line
  was. 75 + 27 = 102, which is `context-size.mjs`'s `instructions` count for `claude-code`.
- **Tokens don't add up** row by row (8 + 5 + 7 + 7 = 27 against ~26): each row is rounded up on its own. Reconcile
  bytes, not tokens.

## Use it on a real run

1. Keep the command as it is and point `--root` at your own checkout instead of `root/`; leave `--root` off to measure
   this repository. Your `AGENTS.md` and target files replace the two files here.
2. Check that each target's rows add up to its `total` line, and that the total matches the `instructions` row of
   `node scripts/lean/context-size.mjs --root <the same root>`.
3. Compare the heading rows before and after a change to see which section moved. The output holds headings and
   counts only, never file text.
