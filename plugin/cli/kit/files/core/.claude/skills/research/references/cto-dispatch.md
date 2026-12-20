# Unattended CTO questions: set up and diagnose dispatch

Load this to set up CTO dispatch, diagnose a run or handle an `ALARM #<n>` line, never for a local topic lookup. Diagnosis comes first and needs no setup rerun; setting up reads on.

The loop answers `research` issues that carry a `Library checked:` line, with no person (#2391). On every sweep, `coordinate` runs `scripts/research-dispatch.mjs sweep --repo <owner>/<repo>` from its checkout of main. It is the only launcher: never start a run for such an issue another way, and never call its `run` yourself.

- **An `ALARM #<n>` line** (exit 1): a question waited 30 minutes with no run. Send one ℹ️ FYI through `ask` naming it, and keep sweeping.
- **Once per revision:** an edit to the question makes a new revision, and the next sweep answers it again. A failed run waits for an edit.
- **A run commented that it stopped?** Check "Set up once" below. Start no run.

**End of diagnosis.** Setup reads on.

- **Set up once** in the personal profile: `[research] planner = ["<command>", "<args>"...]`, the strongest planning model's command, reading the brief on stdin. The library comes from `SKILL.md` step 0. Without either, a run comments that it stopped and releases its label.
- **It posts** only the report's `## Public recommendation` section, after the restricted-term, link and private-path checks, and only when its `Checked: <fact> @ <sha>` line names main's head; otherwise, that the answer is withheld or unverified. The report itself goes to the library as `cto-<issue>-<revision>`.
