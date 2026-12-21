# Where a job runs

Load this when you choose where a job runs: a cloud session, a background sub-agent or this machine.

Cloud first: `[sessions] prefer = "cloud"` in the profile. Unattended work runs in a cloud session. Work that needs this machine runs here. The job names are the ones `[accounts]` uses.

| Job | What it covers | Runs |
|---|---|---|
| `live` | the thread you talk to, the grill | where you are |
| `loop` | the coordinator the live thread starts | a background sub-agent here, or cloud |
| `cto` | the pyramid, re-plans, schema, API, wireframes | cloud |
| `research` | `research`, the competitor scan | cloud |
| `build` | one builder per issue | cloud. Local when it needs a simulator, a device, a signed-in browser, local files or hardware. |
| `review` | `pr-review`, `pr-security`, `qa` before merge | cloud. Local for "my own browser" checks. |
| `evals` | behaviour tests of the skills | cloud or locally |
| `overnight` | the loop under `/afk` | cloud |

`prefer = "local"`, or no cloud sessions in your tool? Everything runs here.
