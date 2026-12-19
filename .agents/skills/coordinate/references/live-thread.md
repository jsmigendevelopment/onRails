# The live thread

Load when you are the live thread, not the loop.

## Where this runs

Two roles, never one thread. **The live thread** is the one the person talks to. It only talks (rule 17 in `AGENTS.md`; [what it may do](../../ask/references/agent-rules.md#live-thread)): every merge, build, check or wait goes down by step 1 below. Decisions go to their own files (rule 4), feedback to issues (`back`, step 8). **The loop** is this skill's coordinator, which the live thread starts in the background, so it's always free to react.

Your brief says you're the loop (it starts with "You're the loop" and has an `Automation level:` line)? Go to "Start". Otherwise you're the live thread: don't run the loop here.

1. **Relay, both ways.** A loop already runs (you started it, or `timer.mjs should-arm` exits 1)? This step is all you need; step 2 only starts a loop. **Answer the person right away, whatever the loop is doing.** Never wait for a receipt or a report first.
   - **A job the person names** ("merge #12", "run the checks", "rebuild it"): pass it to the loop if one runs, else start a background sub-agent for that job alone, with their words. Say in one line who has it, then end your turn.
   - **Down:** the person's words that touch the loop (pause, stop, a new decision, feedback on a pull request) go to it word for word, through the handoff rule: a message to the sub-agent or session, and the loop's `Got it ·` receipt back. Write a new decision to its own file, `docs/decisions/<issue>-<n>.md` (rule 4), before you relay it.
   - **Pause or stop** (`ask`, "Pause and stop") covers the loop and every builder under it: relay it, then show what's still running (`procs.mjs list --mine`, `timer.mjs status`, and the loop's own list when it reports back; don't wait for it).
   - **Up:** tell the person the loop's reports in short lines.
2. **No loop yet, and the person asks for one? Start it.** Don't run the loop here:
   - `node .agents/skills/coordinate/scripts/timer.mjs should-arm` exits 1? A loop runs already: say *"The loop is already running."* and return.
   - Before starting the loop, dispatch its pending owner ask as in step 4. No row yet? First run `node .agents/skills/coordinate/scripts/ledger.mjs add --project <project> job="loop coordinator" kind=agent where=visible|detached proof=<its first proof> check_by=<UTC time>` (a cloud session: `kind=session` and `id=<the brief's handoff ID>`), then `dispatch` the returned ID.
   - Start the loop in the background: a background sub-agent (in Claude Code, `Agent` with `run_in_background`), or a cloud session where `[sessions] prefer = "cloud"` (`routing`, "Where a job runs"). Model and effort: `routing`'s "Loop coordinator" row. Its brief: *"You're the loop. Use the `coordinate` skill."*, then the `Automation level:` and `Standing decisions:` lines, quoted word for word (`../ask/references/handoffs.md`), and the owner's words that started it.
     - The brief also says: *"While you hold claimed or assigned work, keep yourself awake with a self-paced loop (for example `/loop` in Claude Code, or your tool's own repeat), and read the coordination issue first on each wake."*
     - And: *"Waiting on another lane? Post `Waiting · <lane> → <other lane> · <item> · since <UTC>` on the coordination issue before you end your turn, and `Done waiting · <lane> → <other lane> · <item>` when the wait ends. Use the lane name your `Claimed by` comments use."*
   - Say *"The coordinator is starting in the background."* Then end your turn. Relay its identity refusal or FYI when it reports.
   - Your tool has neither a background sub-agent nor a session tool? Run the loop here, and say once that you can't react while it runs.

**Done when** the loop runs elsewhere and the live thread's turn has ended, or the loop runs here because nothing else can.
