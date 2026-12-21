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
