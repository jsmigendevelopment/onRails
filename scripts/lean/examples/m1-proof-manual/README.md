# M1 example: following supplied steps by hand versus isolating the cause of a failure

Synthetic inputs for #3338 slice 2 (AC-3338-2). They are not observed choices and not release evidence.

The question: after a Lean core change, does a request still select the right role? Four plain-language requests sit on the line between `test-by-hand-as-the-user` (follow supplied steps like a person and check the result is right) and `diagnose` (something is broken or failing and the cause is unknown). Two belong to each skill. `scripts/lean/trigger-pairs.mjs` scores two completed choice sheets case by case and host by host.

## Run it

From the repository root:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-proof-manual/before.json scripts/lean/examples/m1-proof-manual/after.json
```

Compare the output with `expected.txt` in this folder: 8 measured, 7 retained, 1 changed, 0 unavailable. Add `--json` for the machine-readable form.

The blank sheet scores as eight unavailable, because nothing has been observed yet:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-proof-manual/blank.json scripts/lean/examples/m1-proof-manual/blank.json
```

Compare with `expected-blank.txt`.

## Files

| File | What it holds |
|---|---|
| `prompts.json` | The four requests, by stable ID (`pm-01` to `pm-04`). No answers. This is the only file the person replaying sees. |
| `answer-key.json` | The expected skill for each ID and a one-line reason. Kept apart from the prompts. |
| `blank.json` | The choice sheet: each case once per host (`claude`, `codex`), 8 rows, `expected` copied from the key and `chosen` empty. |
| `before.json` | Synthetic completed sheet 1: every case picks its expected skill on both hosts. |
| `after.json` | Synthetic completed sheet 2: the same, except `pm-04` on `codex` picks the neighbouring skill, `diagnose`. |
| `expected.txt`, `expected-blank.txt` | The worked results of the two commands above. |

## Cases

| ID | Expected | Why |
|---|---|---|
| pm-01 | `test-by-hand-as-the-user` | Supplied checkout steps to follow as a shopper, checking the total is right. |
| pm-02 | `diagnose` | A test that now fails one run in three, cause unknown; the ask is the cause, not a fix. |
| pm-03 | `diagnose` | Saving broke after some change and nobody knows which; isolate the cause. |
| pm-04 | `test-by-hand-as-the-user` | Written steps to the export, followed by hand, checking the numbers. |

## How to read it

Each case keeps its own row per host. A host that drifts on one case shows as one `changed` pair, even while the other host and the other cases hold. An empty `chosen` is never counted as right or wrong: it is unavailable and left out of the measured total, so a half-filled sheet cannot look better than it is.

## A real run

Copy `blank.json` twice, once per run (before and after the change). Give each host only `prompts.json`, one request per fresh session, and write the skill it actually loads into `chosen` on that host's rows. Leave `chosen` empty for anything you did not observe. Then score the two copies with the command above. Keep the filled sheets local; do not publish worker logs.
