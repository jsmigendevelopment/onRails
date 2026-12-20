# M1 busy session: one session reaching build, three build loads

A synthetic, offline example for #3339, slice 1. There are two sessions. Session one loads `build`'s `SKILL.md` three times. Session two uses only `qa`. Three loads of `build` could look like wide use. `session-reach.mjs` shows that only one session reached `build`: the three loads come from repeated reads in one busy session.

## Run it

From the repository root:

```sh
node scripts/lean/session-reach.mjs --skills scripts/lean/examples/m1-busy-reach/skills scripts/lean/examples/m1-busy-reach/sessions
```

The output should match `expected.txt` in this folder:

```text
Session reach from 2 transcripts, one session each.

| Skill | Sessions | Of | Invocations | File loads |
|---|---|---|---|---|
| build | 1 | 2 | 0 | 3 |
| qa | 1 | 2 | 1 | 0 |
| (other) | 0 | 2 | 0 | 0 |
```

Add `--json` for the same result as data: `build` is `{ "sessions": 1, "invocations": 0, "loads": 3 }` out of `"sessions": 2`.

## Inputs

| File | What it is |
|---|---|
| `sessions/one.jsonl` | One Claude Code session: three `Read` calls of `.agents/skills/build/SKILL.md`. Nothing else. |
| `sessions/two.jsonl` | One Claude Code session: one `Skill` call of `qa`. It never touches `build`. |
| `skills/build/SKILL.md`, `skills/qa/SKILL.md` | A stand-in kit with only these two skills, so the table stays the same when the real kit grows. They hold no real rules. |
| `expected.txt` | The worked result of the command above. |

## Expected counts

| Skill | Sessions reached | Of | Invocations | File loads | Why |
|---|---:|---:|---:|---:|---|
| `build` | 1 | 2 | 0 | 3 | Only session one touches `build`. Its three reads are file loads. |
| `qa` | 1 | 2 | 1 | 0 | Session two invokes `qa` once and reads no file. |
| `(other)` | 0 | 2 | 0 | 0 | No call names a skill outside the stand-in kit. |

## How to read it

- **Sessions** is reach: a skill counts once in each session that loads or invokes it, however often. One of two sessions reached `build`.
- **File loads** is the raw count. Three loads in one session are repeated reads, not wider adoption. Three loads across three sessions would show a reach of 3.
- Compare the two columns before you credit a Lean core change. A shorter `build` entry saves bytes on every load. It does not mean more sessions used the skill.

## Substitute your own inputs

For a real run, drop `--skills` so the installed kit (`.agents/skills`) names the skills. Replace `sessions` with your own local session transcripts, one file per session. The command reads a folder whole:

```sh
node scripts/lean/session-reach.mjs <your session transcripts or folder>
```

Codex rollouts and plain loop logs work too. Keep the transcripts local: the report holds only kit skill names and counts, never paths or text.
