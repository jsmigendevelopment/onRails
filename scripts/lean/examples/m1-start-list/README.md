# M1 start: one extra byte for a wider description character

A synthetic, offline example for #3310, slice 4. Two stand-in skills have names of the same length (`plain`, `acute`) and descriptions that differ in one character only: `cafe` against `café`. `listing-cost.mjs` prices each skill's listing line in bytes, so the `é` (two bytes in UTF-8) costs one byte more than the `e` (one byte). No real kit, no network, no model call.

## Run it

From the repository root:

```sh
node scripts/lean/listing-cost.mjs --root scripts/lean/examples/m1-start-list
```

The output should match `expected.txt` in this folder:

```text
| 1 | acute | 33 | 9 |
| 2 | plain | 32 | 8 |

Total: 2 skills, 65 bytes, ≈ 17 tokens.
```

Add `--json` for the same result as data.

## Inputs

| File | What it is |
|---|---|
| `.agents/skills/plain/SKILL.md` | A stand-in skill: `name: plain`, `description: Use for the cafe menu.` It holds no real rules. |
| `.agents/skills/acute/SKILL.md` | The same skill with one change: `café` (U+00E9) in place of `cafe`. |
| `expected.txt` | The worked result of the command above. |
| `.gitattributes` | Keeps both `SKILL.md` files byte-exact (no line-ending conversion on checkout). |

The command reads `.agents/skills` under `--root`, the Codex target's skills folder and the default target.

## Expected counts

| Skill | Listing line | Bytes | Why |
|---|---|---:|---|
| `plain` | `- plain: Use for the cafe menu.` and LF | 32 | `- ` 2 + name 5 + `: ` 2 + description 22 + LF 1. Every character is ASCII, one byte each. |
| `acute` | `- acute: Use for the café menu.` and LF | 33 | The same 22 characters, but `é` is two bytes in UTF-8, so 23 description bytes. |
| Total | | 65 | 32 + 33. |

## How to read it

- Both lines have the same number of characters and the names are the same length, so the one-byte gap is the `é` alone.
- The listing is priced in UTF-8 bytes, not characters. A description that swaps ASCII for accented letters, typographic quotes or dashes costs more startup bytes than its character count shows.
- Tokens are the tool's rough estimate (bytes / 4, rounded up), so here a one-byte gap shows as one token. Treat tokens as approximate; the bytes are exact.

## Substitute your own inputs

For a real run, drop `--root` so the command measures this repository's installed kit, and pick the target you want:

```sh
node scripts/lean/listing-cost.mjs --target codex
node scripts/lean/listing-cost.mjs --target claude-code
```

Or point `--root` at another local checkout. The report names only skills and byte counts, never file contents.
