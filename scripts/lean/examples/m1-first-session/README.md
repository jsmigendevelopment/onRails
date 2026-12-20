# M1 example: first setup of an undocumented repo versus resuming a configured project

A synthetic, offline example for `scripts/lean/trigger-pairs.mjs` (#3311, slice 2). It checks that a shorter skill
list still sends each request to the right skill: `join` the first time someone opens a repository that has no project notes yet, `back` when they return to a project that is already set up. No live data, no network and no model calls.

## Files

- `prompts.json`: four original requests, each with a stable ID. No answers in it.
- `key.json`: the answer key, kept apart: the expected skill for each ID and a one-line reason.
- `sheet-blank.json`: the choice sheet for both hosts (`claude` and `codex`), four rows each, `chosen` left empty.
- `sheet-before.json`, `sheet-after.json`: two completed synthetic sheets (see "The case").
- `score.mjs`: adds the key's expected skill to each sheet row by ID, then runs the real `trigger-pairs.mjs`.
- `expected.txt`, `expected-blank.txt`: the worked results.

| ID | Expected | Why |
|---|---|---|
| `m1-ses-01` | `join` | First visit to a repository with no notes: set it up. |
| `m1-ses-02` | `back` | A configured project the person is returning to. |
| `m1-ses-03` | `join` | No state file yet and the person is new to the code: onboard. |
| `m1-ses-04` | `back` | An ongoing, already documented project resumed in a new session. |

## Run it

From the repository root:

```sh
node scripts/lean/examples/m1-first-session/score.mjs scripts/lean/examples/m1-first-session/sheet-before.json scripts/lean/examples/m1-first-session/sheet-after.json
```

Add `--json` before the paths for the same counts as JSON. Compare the output with `expected.txt`.

Blank sheets, nothing observed yet:

```sh
node scripts/lean/examples/m1-first-session/score.mjs scripts/lean/examples/m1-first-session/sheet-blank.json scripts/lean/examples/m1-first-session/sheet-blank.json
```

Compare with `expected-blank.txt`.

## The case

`sheet-before.json` records the full skill list: all four requests go to the expected skill on both hosts. In
`sheet-after.json`, the shorter list, one synthetic choice moves to its neighbour on one host only: `m1-ses-02` on
`claude` goes to `join` instead of `back`. The same case on `codex` is untouched.

## Expected result

```
Retained: 7
Changed: 1
Unknown name (not a kit skill): 0
Unavailable (no recorded choice on both sides): 0
```

How to read it:

- **8 measured:** four cases on each of two hosts. Each host is its own pair, so the hosts are never merged.
- **7 retained:** expected before and after.
- **1 changed:** `m1-ses-02` on `claude` only.
- **Blank sheets: 8 unavailable, 0 measured.** An empty `chosen` is not a choice, and `score.mjs` never fills one in.

These are synthetic demonstrations of the measurement, not observed release results.

## Use it on a real run

1. Copy `sheet-blank.json` twice: one for the full skill list, one for the shorter one.
2. On each host, give each prompt from `prompts.json` to a fresh session with that skill list, and write the skill it
   picked in `chosen` on that host's row. Leave a row empty if you didn't observe it.
3. Run `score.mjs` on the two sheets. The output holds counts only: no IDs, hosts or prompt text.
