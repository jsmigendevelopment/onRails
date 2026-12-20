# M1 busy session: first reads apart from repeat reads

A synthetic, offline example for #3339, slice 2. Two sessions read the same skill entry, `build`'s `SKILL.md`. Session one reads it three times. Session two reads it once. Four reads in all, but only two sessions took up the skill. `session-overlap.mjs` keeps the two apart: two first reads (one per session) and two repeat reads (both in session one).

## Run it

From the repository root:

```sh
node scripts/lean/session-overlap.mjs scripts/lean/examples/m1-busy-first/sessions
```

The output should match `expected.txt` in this folder:

```text
Skill entry reads per session, summed over 2 sessions (counts only).

| Skill | First reads | Repeat reads | Reference reads | Commands |
|---|---|---|---|---|
| build | 2 | 2 | 0 | 0 |
| total | 2 | 2 | 0 | 0 |
```

## Expected counts

| Session | Entry reads | First reads | Repeat reads |
|---|---|---|---|
| `sessions/one.jsonl` | 3 | 1 | 2 |
| `sessions/two.jsonl` | 1 | 1 | 0 |
| Total | 4 | 2 | 2 |

## How to read it

- **First reads** count sessions that opened the entry at least once. Two means the skill reached two sessions: wider adoption.
- **Repeat reads** count extra reads inside a session that had already read it. Two means one busy session re-read it twice: repetition, not adoption.
- Four reads alone would hide the split. A shorter entry saves bytes on every read, but cutting repeats is a different fix from reaching fewer sessions.
- Reference reads and commands are zero here: the sessions only read `SKILL.md` with the Read tool.
- `--json` prints the same result as data: `{ "sessions": 2, "skills": { "build": { "first": 2, "repeat": 2, "references": 0, "commands": 0 } }, ... }`.

## Substitute your own inputs

`sessions/one.jsonl` and `sessions/two.jsonl` are hand-written Claude Code transcript lines, one Read tool call per line. They contain no real logs. For a real run, point the command at your own local session logs instead, one file per session (a folder is read whole):

```sh
node scripts/lean/session-overlap.mjs <your session log files or folder>
```

Codex rollouts and plain loop logs work too. Keep the logs local: the output holds only counts and kit skill names.
