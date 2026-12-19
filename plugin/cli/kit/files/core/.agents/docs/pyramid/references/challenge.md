# The plan challenge (#2410)

One fresh "break the plan" read of a CTO plan or high-risk decision, **only on a trigger**. The scripted checks (`check-plan.mjs`, the issues checks) still run on every plan. A second view of every plan failed fact-checking (`docs/research/plan-review-cost.md`), so this is a **log-only pilot**: the verdict informs and never holds up the hand-off.

## Triggers

`node .agents/skills/pyramid/scripts/challenge.mjs triage <file>` reads `docs/pyramid.md` or a decision file, prints each trigger met, and always logs the plan to `docs/challenges/pilot.jsonl`. None: `challenge: none`, no read.

| Trigger | Meets it when |
|---|---|
| `risky-step` | A risky or one-way step: a migration, a backfill, dropped or deleted data, a schema change, "one-way". |
| `open-input` | `[NEEDS CLARIFICATION]`, `TBD` or an open question. |
| `dependent-chain` | Three or more steps must be built in sequence. |
| `parked-parent` | `--parked-parent`: the parent issue was parked before. |
| `replaced-decision` | The file says `Replaces decision <id>`. |
| `sensitive-decision` | A decision touches privacy, security, public wording, money or irreversible data. |

## Run the read

1. **Who reads.** Triage names the challenger: `[routing] challenger = "<model>"` in the profile, else the CTO's model in a fresh session (it says so).
2. **The blind brief.** `challenge.mjs brief <file> > <brief.md>` writes the question, trigger kinds and evidence, without the first answer (a plan's steps table; a decision's Decision, Why and Originator lines).
3. **Its own answer first.** Start the challenger as a sub-agent with only the brief. It writes its answer to a file, then `challenge.mjs reveal <file> --own <its answer>` shows the first answer. `reveal` refuses until that file holds an answer.
4. **The verdict file.** The lines the brief ends with: `Verdict: CLEAR | REVISE | NEEDS DECISION`, `Steps:`, `Why:`, and for NEEDS DECISION `Option A:` and `Option B:`, each with `· default: <what happens if the owner does nothing> · re-check: YYYY-MM-DD`.
5. **Check it.** `challenge.mjs verdict <file> --answer <verdict file>` refuses a REVISE or NEEDS DECISION naming a step the plan lacks, and a NEEDS DECISION without two full options. A plan failing the scripted checks becomes REVISE naming those steps, never CLEAR. It logs the verdict and the steps caught beyond the scripts.

## After the verdict

- **CLEAR:** hand off to `issues`.
- **REVISE:** fix the named steps, re-run `check-plan.mjs`, then one recheck: `verdict ... --round 2`. It ends CLEAR or NEEDS DECISION; no round 3.
- **NEEDS DECISION:** planner and challenger disagree. Add `--add-to docs/state.md`: the entry goes under "Waiting on you" with only the affected steps and the two options. Label the issue `needs-human` and ping a ⏳ decision (`ask`). Unnamed steps go on.

## Promotion

The pilot stays log-only until `docs/challenges/pilot.jsonl` shows a verdict whose `beyondScripts` names a real defect the scripted checks missed. Promoting it to a gate is the owner's call.
