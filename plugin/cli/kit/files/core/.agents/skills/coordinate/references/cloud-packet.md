# A cloud brief's decision packet (#2068)

A cloud job has no library, so before step 2 dispatches one, build its packet here.

1. **Build it** from the issue's open questions: `node .agents/skills/research/scripts/research-lookup.mjs packet "<the issue's open questions>" --task <owner>/<repo>#<n>`.
2. **Paste the JSON into the brief** as printed. It holds decisions and opaque `r-` references only: never the library's name, slugs or paths. Add none of them yourself.
3. **The job answers from it** (`research-lookup.mjs "<question>" --packet <file>`). A job that needs more reports an access gap.

Then return to step 2.
