# The plan challenge (#2410)

One fresh "break the plan" read for a CTO plan or a high-risk decision. It runs **only on a trigger**. The scripted checks (`check-plan.mjs`, the issues checks) still run on every plan. A second view of every plan did not survive fact-checking (`docs/research/plan-review-cost.md`), so this is a **log-only pilot**: the verdict informs, and it never holds up the hand-off.

## Triggers

`node .agents/skills/pyramid/scripts/challenge.mjs triage <file>` reads `docs/pyramid.md` or a decision file and prints each trigger it meets:

| Trigger | Meets it when |
|---|---|
| `risky-step` | A step is risky or a one-way door: a migration, a backfill, dropped or deleted data, a schema change, "one-way". |
| `open-input` | The file has `[NEEDS CLARIFICATION]`, `TBD` or an open question. |
| `dependent-chain` | Three or more steps must be built one after another. |
| `parked-parent` | You pass `--parked-parent`: this plan's parent issue was parked before. |
| `replaced-decision` | The file says `Replaces decision <id>`. |
| `sensitive-decision` | A decision touches privacy, security, public wording, money or irreversible data. |

No trigger: `challenge: none`, no read. Either way, triage writes the plan's log line to `docs/challenges/pilot.jsonl`.

## Run the read

1. **Who reads.** Triage names the challenger. `[routing] challenger = "<model>"` in the profile sets another model family. With none set, it says so, and the read runs on the CTO's model in a fresh session.
2. **The blind brief.** `challenge.mjs brief <file> > <brief.md>` writes the question, the trigger kinds and the evidence. It leaves out the first answer: a plan's steps table, or a decision's Decision, Why and Originator lines.
3. **Its own answer first.** Start the challenger as a sub-agent with only the brief. It writes its own answer to a file, then runs `challenge.mjs reveal <file> --own <its answer>` to read the first answer. `reveal` refuses until that file holds an answer.
4. **The verdict file.** It writes the lines the brief ends with: `Verdict: CLEAR | REVISE | NEEDS DECISION`, `Steps:`, `Why:`, and for NEEDS DECISION, `Option A:` and `Option B:`, each with `· default: <what happens if the owner does nothing> · re-check: YYYY-MM-DD`.
5. **Check it.** `challenge.mjs verdict <file> --answer <verdict file>`. It refuses a REVISE or NEEDS DECISION that names a step the plan doesn't have, and a NEEDS DECISION without two full options. A plan the scripted checks fail can't be CLEAR: it becomes REVISE naming those steps. It logs the verdict and which steps it caught beyond the scripts.

## After the verdict

- **CLEAR:** hand off to `issues`.
- **REVISE:** fix the named steps, re-run `check-plan.mjs`, then one recheck: `verdict ... --round 2`. A recheck ends CLEAR or NEEDS DECISION. There is no round 3.
- **NEEDS DECISION:** the planner and the challenger disagree. Add `--add-to docs/state.md`: the entry goes under "Waiting on you" with the affected steps only and the two options. Then label the issue `needs-human` and ping a ⏳ decision (`ask`). The steps it doesn't name go on.

## Promotion

The pilot stays log-only until `docs/challenges/pilot.jsonl` shows a verdict whose `beyondScripts` names a real defect the scripted checks missed. Promoting it to a gate is the owner's call.
