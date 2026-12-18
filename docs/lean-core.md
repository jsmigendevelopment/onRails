# Lean core

How much onRails puts in an agent's context before the person's first message, and how far that has to drop.

## How it's measured

Run `node scripts/lean/context-size.mjs` (add `--json` for scripts). For each agent target it counts the bytes, and about a quarter of that in tokens, of:

- **instructions:** `CLAUDE.md` with its `@AGENTS.md` import for Claude Code, `AGENTS.md` for Codex;
- **skills:** one `- name: description` line per skill (`.claude/skills` for Claude Code, `.agents/skills` for Codex);
- **hook:** the `docs/state.md` excerpt that the SessionStart hook prints. Its branch, last-commit and update lines change from run to run, so they're left out.

Two runs on the same commit print the same numbers. It doesn't count the user-level plugin skills or the agent's own system prompt: onRails doesn't control those.

## Baseline (#2478)

Measured on `aimain` at 275966cf, 2026-12-18:

| Target | Instructions | Skills (30) | Hook | Total |
|---|---|---|---|---|
| Claude Code | 7,326 B | 4,959 B | 2,645 B | **14,930 B (~3,733 tokens)** |
| Codex | 7,325 B | 4,959 B | 2,645 B | **14,929 B (~3,733 tokens)** |

The issue's earlier estimate (~39 KB) predates the cuts to `AGENTS.md` and to skill descriptions. This table replaces it.

## M1 target

**40% lower than the baseline:** at most **8,958 B (~2,240 tokens)** per target. Re-run the script after each lean-core change and update the table.

## Progress

| Change | Claude Code | Codex |
|---|---|---|
| Before #2549 (aimain 18bd5a3f) | 13,590 B (~3,398 tokens) | 13,589 B (~3,398 tokens) |
| #2549: the tech grill moves into `idea` (skills 30 → 29) | 13,460 B (~3,365 tokens) | 13,459 B (~3,365 tokens) |
