# back: the report after a long return

Read this only when `/back` step 5 finds a long return: back after a night, or with merges, failures or parked work to show. A 3-line report after a short break never loads it. The since-merge line, research count, "Waiting on you", FYI, machine and retro lines still run from `SKILL.md`, in its order.

## Layout

At most 10 lines. The since-merge line stays first. Each section is a count plus the top three items, with links to the rest (the board, `docs/state.md`, the pull request list).

## Sections

Add these to `SKILL.md`'s step 5 lines, in this order, before "Waiting on you":

1. **To try:** the "To try" list in `docs/state.md`, newest first: what to do and what they'll see, with the test link.
2. **Merged:** split into *checked and passed*, *checked and failed*, and *not checked yet*, with test links. Under each, the line `node .agents/skills/coordinate/scripts/insights-runs.mjs --pr <n> --brief` prints: who built and reviewed it, at what effort, how long (#129).
3. **Failed or parked,** and why.

After the machine line, before the retro lines:

4. **Anyone else** who touched the repo (step 4's findings).
