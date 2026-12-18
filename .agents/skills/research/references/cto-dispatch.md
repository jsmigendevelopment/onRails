# Unattended CTO questions: set up and diagnose dispatch

Load this when setting up CTO dispatch, diagnosing a run, or when a sweep prints an `ALARM #<n>` line. A local topic lookup never needs it.

The loop answers `research` issues that carry a `Library checked:` line with no person in the step (#2391). `coordinate` runs `scripts/research-dispatch.mjs sweep --repo <owner>/<repo>` from its checkout of main on every sweep. It is the only launcher: never start a run for such an issue another way, and never call its `run` yourself.

- **Set up once** in the personal profile: `[research] planner = ["<command>", "<args>"...]`, the strongest planning model's command, reading the brief on stdin. The library comes from `SKILL.md` step 0. Without either, a run comments that it stopped and releases its label.
- **What it posts:** only the report's `## Public recommendation` section, after the restricted-term, link and private-path checks, and only when its `Checked: <fact> @ <sha>` line names main's head. Otherwise it posts that the answer is withheld or unverified. The report itself goes to the library as `cto-<issue>-<revision>`.
- **Once per revision:** an edit to the question makes a new revision, and the next sweep answers it again. A failed run waits for an edit.
- **An `ALARM #<n>` line** (exit 1): a question waited 30 minutes with no run. Send one ℹ️ FYI through `ask` naming it, and keep sweeping.
