# M1 example: web-only Workers setup or shared web and Expo setup

These are synthetic inputs for #3337 slice 2 (AC-3337-2). They are not measured sessions and not release evidence.

The case: four plain-language setup requests. Two belong to `stack-tanstack-start`: a website on Workers and nothing else. Two belong to `stack-monorepo-expo`: a website and an Expo app in one repo. Each request is replayed on Claude Code and on Codex, giving eight choices per sheet. Two completed sheets are compared with `scripts/lean/trigger-pairs.mjs`. On the second sheet one choice changes on one host only, so the report should keep that host's change apart.

## Run it

From the repository root:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-setup-host/first.json scripts/lean/examples/m1-setup-host/second.json
```

Compare the output with `expected.md` in this folder. Add `--json` for the machine-readable form.

Blank sheets have nothing to score:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-setup-host/blank.json scripts/lean/examples/m1-setup-host/blank.json
```

Compare that output with `expected-blank.md`.

## Inputs

| File | What it stands for |
|---|---|
| `prompts.md` | The four requests, each with a stable ID. The answers are not in this file. |
| `answer-key.json` | The expected skill for each ID and a one-line reason. Kept apart from the prompts. |
| `blank.json` | The choice sheet for both hosts, with `chosen` left empty. Copy it and fill in `chosen` for each row. |
| `first.json` | Completed sheet, first run: every choice on both hosts matches the key. |
| `second.json` | Completed sheet, second run: `setup-host-04` on Codex picked `stack-tanstack-start`, its neighbour. Every other choice is unchanged. |

## Expected counts

| Sheets | Measured | Retained | Changed | Unavailable |
|---|---|---|---|---|
| `first.json` -> `second.json` | 8 | 7 | 1 | 0 |
| `blank.json` -> `blank.json` | 0 | 0 | 0 | 8 |

Each case ID is scored once per host. The change on Codex does not touch the Claude Code row for the same case, which stays retained. An empty choice is never treated as correct. It is unavailable and stays out of the measured count.

## A real run

Copy `blank.json` twice, before and after an instruction change. Show each request from `prompts.md` to each host in a fresh session. Write the skill it picked into `chosen`. Leave `chosen` empty when you have no record. Then score the two copies:

```sh
node scripts/lean/trigger-pairs.mjs <before sheet> <after sheet>
```

Keep the filled sheets local and do not publish worker logs. The script never reads prompt text. Its report shows counts only.
