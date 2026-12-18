# Land the held records

Read this only when `/back` calls `retro` and you reach step 7, or when a caller lands records after `/retro` returns (`retro`, Callers).

**Land the held records** (#748). Only when `/back` calls this skill, run `node .agents/skills/coordinate/scripts/insights.mjs land --now --repo <owner>/<repo>` from your checkout of main, so the retro's own records leave this checkout. It prints the records pull request's number: verify it with `node .agents/skills/coordinate/scripts/insights.mjs land --verify <number> --repo <owner>/<repo>`, then squash-merge it as `coordinate` step 10 says. The loop's later sweeps land the rest by batch. Exit 1 or a red gate: note the number under "Retro". Exit 2: note it under "Retro".
