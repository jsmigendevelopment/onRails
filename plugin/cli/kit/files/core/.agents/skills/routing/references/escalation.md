# Escalation

Load this to decide whether to escalate a job after a verified failure (`SKILL.md`, "Escalation"). Start on the role's default: only a failed check or a rejected review counts, not a hunch.

- **One step per verified failure, two steps at most.** The builder goes Sonnet to Opus, then effort up: Sonnet · medium, Opus · medium, Opus · high. Starting on Opus · medium? High, then extra-high where the model has it.
- **Infrastructure errors and process blocks don't count against the model:** network or rate-limit errors, sandbox blocks, a missing key, a runner down, merge conflicts. Fix the cause, then rerun the same step.
- **Still failing after two steps?** Stop climbing. Escalation never reaches the strongest tier on its own. `coordinate`'s review cap follows this: with a step left, the extra round takes that step, never the next tier; with none left, go straight to the split (#406).
- **The profile's pick is step one.** No step above it in the profile? Don't climb: a builder on its `everyday` model at its highest effort has no step left.
