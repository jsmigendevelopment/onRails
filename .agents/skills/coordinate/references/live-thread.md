# The live thread

Load when you are the live thread, not the loop.

## Where this runs

Two roles, never one thread:

- **The live thread** is the one the person talks to. It answers, records decisions (each its own file, `docs/decisions/<issue>-<n>.md`, rule 4), files feedback as issues (`back`, step 8), relays the person's words to the loop, and reports. It only talks (rule 17 in `AGENTS.md`): every merge, build, check or wait goes down. It never runs the loop, so it's always free to react.
- **The loop** is this skill's coordinator. The live thread starts it as a background sub-agent or a cloud session.

Check which one you are first:

1. **Your brief says you're the loop** (it starts with "You're the loop" and has an `Automation level:` line)? Go to "Start".
2. **Otherwise you're the live thread.** Don't run the loop here:
   - `node .agents/skills/coordinate/scripts/timer.mjs should-arm` exits 1? A loop runs already: say *"The loop is already running."* and return.
   - Before starting the loop, dispatch its pending owner ask as in step 4. If it has no row yet, first run `node .agents/skills/coordinate/scripts/ledger.mjs add --project <project> job="loop coordinator" kind=agent where=visible|detached proof=<its first proof> check_by=<UTC time>`, then use the returned ID with `dispatch` as in step 4. Use `kind=session` for a cloud session and `id=<the brief's handoff ID>`.
   - Start the loop in the background: a background sub-agent (in Claude Code, `Agent` with `run_in_background`), or a cloud session where `[sessions] prefer = "cloud"` (`routing`, "Where a job runs"). Model and effort: `routing`'s "Loop coordinator" row. Its brief: *"You're the loop. Use the `coordinate` skill."*, then the `Automation level:` and `Standing decisions:` lines, quoted word for word (`../ask/references/handoffs.md`), and the owner's words that started it.
     - The brief also says: *"While you hold claimed or assigned work, keep yourself awake with a self-paced loop (for example `/loop` in Claude Code, or your tool's own repeat), and read the coordination issue first on each wake."*
     - And: *"Waiting on another lane? Post `Waiting · <lane> → <other lane> · <item> · since <UTC>` on the coordination issue before you end your turn, and `Done waiting · <lane> → <other lane> · <item>` when the wait ends. Use the lane name your `Claimed by` comments use."*
   - Say *"The coordinator is starting in the background."* Then end your turn. Relay its identity refusal or FYI when it reports.
   - Your tool has neither a background sub-agent nor a session tool? Run the loop here, and say once that you can't react while it runs.
3. **Relay, both ways:**
   - **Answer the person right away, whatever the loop is doing.** Never wait for a receipt or a report first.
   - **A job the person names** ("merge #12", "run the checks", "rebuild it"): pass it to the loop if one runs, else start a background sub-agent for that job alone, with their words. Say in one line who has it, then end your turn.
   - **Down:** the person's words that touch the loop (pause, stop, a new decision, feedback on a pull request) go to it word for word, through the handoff rule: a message to the sub-agent or session, and the loop's `Got it ·` receipt back. A new decision is written to its own file, `docs/decisions/<issue>-<n>.md` (rule 4), first, then relayed.
   - **Pause or stop** (`ask`, "Pause and stop") covers the loop and every builder under it: relay it, then show what's still running (`procs.mjs list --mine`, `timer.mjs status`, and the loop's own list when it reports back; don't wait for it).
   - **Up:** the loop's reports come back to the live thread, which tells the person in short lines.

   **Done when** the loop runs elsewhere and the live thread's turn has ended, or the loop runs here because nothing else can.
