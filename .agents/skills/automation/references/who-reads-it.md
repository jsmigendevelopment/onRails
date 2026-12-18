# Who reads it

Load when you trace which skill reads an automation switch. Setting or reading the level doesn't need it.

## By switch

| Switch | Read by |
|---|---|
| Loop | `coordinate` |
| Merges, tiny, normal and risky lane | `coordinate` merges; `pr-review` says whether the person looks first; `issues` writes who merges into each issue's lane |
| Opens pull requests | `coordinate`, `build` |
| In flight at once | `coordinate` |
| Overnight loop | `afk` |
| Ping level | `notify.mjs` (via `ask`) |

## By skill

| Skill | Uses it for |
|---|---|
| `coordinate` | Whether the loop runs, how many issues are in flight, who merges each lane, and whether it opens pull requests. |
| `build` | Whether to open the pull request or stop at a pushed branch. |
| `pr-review` | Whether the verdict says the person must look before merge (below Full; on Full it says no, outside the always-stop list). |
| `issues` | Writing who merges into each issue's lane. |
| `afk` | Whether the loop keeps going overnight. |
| `notify.mjs` (via `ask`) | The ping level. |
