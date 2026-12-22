# Skill trigger check (#2379)

Do the shortened skill descriptions still pick the same skill as the longer ones? The check has three parts:

- `prompts.json`: 20 real prompts, each one text from an eval scenario's `prompt.md`, with the skill or skills each prompt expects. `t20` is a control that expects `none`.
- `descriptions-before.json`: each current skill's description at `aa50a4484` (2026-12-13), the oldest revision in local history.
- `selector.mjs`: builds the selector's brief and scores two pick files.

A selector is a fresh model with no other context. It sees only the skill names, the descriptions and the prompts, never the expected picks. It runs once on the old descriptions and once on the current ones. The check passes when every prompt gets the same pick from both runs, and each pick is one the prompt expects.

```bash
node evals/skill-triggers/selector.mjs prompt before > before.txt   # give each brief to a fresh model
node evals/skill-triggers/selector.mjs prompt now > now.txt
node evals/skill-triggers/selector.mjs score before.json now.json    # exit 0 = same, expected picks
```

`evals/test/skill-triggers.test.mjs` checks the 260-byte cap (AC-2379-1) and the fixture: real prompts, known skills, a brief with no answers, and scoring (AC-2379-2).

## Run 2026-12-21

| Selector | Before (5,493 B in all, longest 196 B) | Now (2,855 B in all, longest 162 B) | Result |
|---|---|---|---|
| Sonnet, fresh sub-agent | 20 of 20 expected | 20 of 20 expected | pass: 20 of 20 the same |
| Haiku, fresh sub-agent | 20 of 20 expected | 20 of 20 expected | pass: 20 of 20 the same |

The picks are in `runs/`. The two models differ only on `t18` (Stripe "invalid API key"): Sonnet picks `secrets` and Haiku picks `diagnose`. Both are accepted, and each model made the same pick before and after.

The prompts cover the riskiest cuts: "test it by hand" left `test-by-hand-as-the-user` (`t17`), "or a brief that says use the build skill" left `build` (`t05`), and "a blocker" left `ask` (`t14` to `t16`). Each one still picks the same skill.

## Codex pairs (#4166)

Since Codex CLI 0.176.0 (2026-12-10), the model's first skill list shows only each skill's name and location, not its description. `codex.mjs` checks that onRails skills still get picked there.

- `codex-pairs.json` names ten prompts from `prompts.json`. Each runs twice at the same effort: as written (unnamed), and with `Use the <skill> skill.` in front (named).
- A run records every `.agents/skills/<name>/SKILL.md` its commands open, in order, and the result file keeps that list (`opened`), so a scoring change needs no new runs. A skill only named in the model's text doesn't count.
- The pick is the first opened skill that `AGENTS.md` doesn't tell every session to open. Every session opens `ask` first, so `ask` counts only when it is the expected skill (#4171).
- A run is right, a miss (no pick), wrong, or late: a wrong pick first and the right skill opened after it. Late is not a miss.
- The check passes when unnamed runs pick the right skill as often as named ones, or when the `## Skills` table in `AGENTS.md` names every skill an unnamed run missed. The result records the Codex version and the effort, or it fails.

```bash
node evals/skill-triggers/codex.mjs run --effort medium      # opt-in: 20 `codex exec` runs on your Codex login
node evals/skill-triggers/codex.mjs score evals/skill-triggers/runs/<date>-codex-<version>.json
```

Where unnamed runs miss, add one short row per missed skill to the `AGENTS.md` Skills table (and its kit copy, `plugin/cli/kit/files/core/AGENTS.md`), then score again. Don't lengthen the skills. Claude Code still lists descriptions, so nothing changes there.

`evals/test/skill-triggers-codex.test.mjs` covers the pairs, reading a pick from a transcript, and the scoring offline (AC-4166-1 to AC-4166-4). No Codex run is saved yet.
