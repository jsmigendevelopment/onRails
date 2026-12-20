# M1 busy: price first use apart from repeated reads

A synthetic, offline example for #3339, slice 3. One session opens the same 120-byte skill entry (`build/SKILL.md`) three times. `repeat-cost.mjs` charges the first open to first use and the other two to repeated reads. No real session, no network, no model call.

## Run it

From the repository root:

```sh
node scripts/lean/repeat-cost.mjs --skills scripts/lean/examples/m1-busy-price/skills scripts/lean/examples/m1-busy-price/logs
```

The output should match `expected.txt` in this folder:

```text
| build | 120 | 1 | 2 | 120 | 240 | 0 |
| total | - | 1 | 2 | 120 | 240 | 0 |
```

Add `--json` for the same result as data.

## Inputs

| File | What it is |
|---|---|
| `skills/build/SKILL.md` | A stand-in skill entry of exactly 120 ASCII bytes, LF line endings. It holds no real rules. |
| `logs/session.jsonl` | One Claude Code session: three `Read` calls of `.agents/skills/build/SKILL.md`. Nothing else. |
| `expected.txt` | The worked result of the command above. |
| `.gitattributes` | Keeps `SKILL.md` byte-exact (no CRLF conversion on checkout), so the 120 bytes hold on every machine. |

## Expected counts

| Column | Value | Why |
|---|---:|---|
| Entry bytes | 120 | The size of `skills/build/SKILL.md` on disk. |
| First reads | 1 | The first open of the entry in the session. |
| Repeat reads | 2 | The second and third opens in that same session. |
| First-read bytes | 120 | 1 × 120. |
| Repeat bytes | 240 | 2 × 120. |
| Commands | 0 | No slash command or `Skill` call, so nothing is counted without a file read. |
| Unpriced | 0 first, 0 repeat | `build` is in the example kit. |

## How to read it

- Of the 360 entry bytes this session read, 120 paid for first use and 240 were repeats of text it already had.
- A lean cut that shortens the entry saves on both columns. A change that stops the re-reads, such as keeping the entry in view, saves only the 240.
- These are estimates of file bytes read, not startup context and not billed tokens.

## Substitute your own inputs

For a real run, point `--skills` at the installed kit (the default, `.agents/skills`, when you leave it out) and replace `logs` with your own local session logs or a folder of them:

```sh
node scripts/lean/repeat-cost.mjs <your session logs or folder>
```

Each file counts as one session, so reads are only repeats within the same file. Keep the logs local. The report names only kit skills and counts, never paths.
