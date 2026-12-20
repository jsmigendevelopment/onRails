# M1 example: updating the installed kit versus upgrading an app package

Synthetic inputs for #3337 slice 1 (AC-3337-1). They are not measured sessions and not release evidence.

The case: four plain-language requests sit close together. Two ask to update the installed onRails kit (`update`). Two ask to upgrade a package the app uses (`dependencies`). A shorter skill list must still send each request to the right skill on both hosts. `scripts/lean/trigger-pairs.mjs` scores two completed choice sheets, one before a change and one after.

## Run it

From the repository root:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-setup-kit/before.json scripts/lean/examples/m1-setup-kit/after.json
```

Compare the output with `expected.md` in this folder. Add `--json` for the machine-readable form.

Blank sheets score nothing:

```sh
node scripts/lean/trigger-pairs.mjs scripts/lean/examples/m1-setup-kit/blank.json scripts/lean/examples/m1-setup-kit/blank.json
```

Compare that output with `expected-blank.md`.

## Inputs

| File | What it holds |
|---|---|
| `prompts.json` | The four requests, by case ID. Prompt text only, no answers. Show only this to the model. |
| `answer-key.json` | The expected skill for each case ID, with a one-line reason. Kept apart from the prompts. |
| `blank.json` | The choice sheet for both hosts: one row per case and host, `chosen` left empty. Copy it to record a run. |
| `before.json` | A completed sheet: every case on both hosts picked its expected skill. |
| `after.json` | A completed sheet: the same, except `kit-3` on Codex picked `update`, the neighbour, instead of `dependencies`. |

The sheets copy `expected` from `answer-key.json`, because the scoring command needs it on each row. It ignores every other field.

## The cases

| ID | Request | Expected | Why |
|---|---|---|---|
| `kit-1` | Is the onRails kit in this repo on the newest version? Bring it up to date if it is behind. | `update` | It asks whether the installed kit itself is current. |
| `kit-2` | A new onRails release came out this week. Refresh the agent instructions and plugin installed here. | `update` | Refreshing the installed instructions and plugin is a kit update, not an app package. |
| `kit-3` | Our date library is two major versions behind. Move the app onto its latest release. | `dependencies` | Moving an app library to a new major release is a package upgrade. |
| `kit-4` | Bump the charting package the dashboard uses to its newest version and tell me what breaks. | `dependencies` | Bumping one package the app imports is a package upgrade, even though it says "newest version". |

## Expected counts

| Sheets | Retained | Changed | Unavailable |
|---|---|---|---|
| `before.json` -> `after.json` | 7 | 1 | 0 |
| `blank.json` -> `blank.json` | 0 | 0 | 8 |

Each case is scored once per host, so four cases give eight pairs. The one changed pair is `kit-3` on Codex. Claude Code keeps all four. A blank row is unavailable, never counted as a miss.

## How to read it

Hosts are paired, not merged. One host drifting to the neighbour skill shows up as one changed pair, even when the other host stays right. An empty row means no observation, so blank sheets show eight unavailable and zero measured.

## A real run

Copy `blank.json` twice. Give each host the prompts from `prompts.json` before and after your change, and write the skill it picked into `chosen`. Keep the filled sheets local; do not publish worker logs.

```sh
node scripts/lean/trigger-pairs.mjs <your before sheet> <your after sheet>
```
