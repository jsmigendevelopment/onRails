# Land the held records

Read this when `/back` calls `retro` at step 7, or when a caller lands records after `/retro` returns (`retro`, Callers).

**Land the held records** (#748). Only when `/back` calls this skill, run `node .agents/skills/coordinate/scripts/insights.mjs land --now --repo <owner>/<repo>` from your checkout of main. It prints a pull request number: verify it with `node .agents/skills/coordinate/scripts/insights.mjs land --verify <number> --repo <owner>/<repo>`, then squash-merge it as `coordinate` step 10 says. Later sweeps land the rest by batch. Exit 1, exit 2 or a red gate: note it under "Retro".
