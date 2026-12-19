# A cloud brief's decision packet (#2068)

Step 2 of the loop sends you here before you dispatch a cloud job. A cloud job has no library, so it answers its open questions from a packet you build on this machine.

1. **Build the packet here,** from the issue's open questions: `node .agents/skills/research/scripts/research-lookup.mjs packet "<the issue's open questions>" --task <owner>/<repo>#<n>`.
2. **Paste the JSON into the brief** as it printed. It holds decisions and opaque `r-` references only: never the library's name, slugs or paths. Add none of them to the brief yourself.
3. **The job answers from the packet** (`research-lookup.mjs "<question>" --packet <file>`). A job that needs more reports an access gap.

Then go back to step 2 and pick the work.
