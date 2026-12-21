# Timers, the supervisor and restarts

Load at Start, step 1: arming, firing or stopping the sweep timer or the supervisor, and after a restart. `T` below is `node .agents/skills/coordinate/scripts/timer.mjs`. It keeps the timer in the `Sweep timer:` line of `docs/state.md`. Never edit that line by hand. The turn is an existing timer firing? Read "A firing" and stop at "Every other start" unless it sends you there.

## A firing

Check the tag before any work. Hands-on? Skip it: run only what the person asked for.

- **The sweep timer** (the turn says *"Sweep timer fired <tag> <kind>"*): run `T fired <tag> <kind>`, then the sweep. Step 10 re-arms only if `fired` exited 0: that tag is the live timer. It printed `stale-cancel <tag>`? Cancel the repeating timer whose message has that tag, by its own id.
- **A long turn** of 20 minutes or more runs `T refresh` at least every 20 minutes, so `T supervise` prints `alive` for a busy loop and never starts a second coordinator. It changes no tool timer.

**A sweep timer firing stops here.** Read on only for a supervisor firing or when loop step 1 cancels the supervisor.

- **The supervisor** (the turn says *"Supervisor <tag>: …"*): run `T supervise`. `restart`: this session died with work left, so run `coordinate` from the top: a cold start, under "Every other start". `alive` or `stopped`: do nothing.
- **Loop step 1 cancels the supervisor** (below Full, presence isn't `away` or the `/afk` section is closed): cancel it by the tool's id on each live `Supervisor:` line, then `T supervisor-cancelled`. This is the supervisor half of "To stop".

## Every other start

1. **One sweep timer,** every 10 minutes. Hands-on? Skip it: run only what the person asked for.
   - **A firing:** "A firing" above.
   - **Any other start** (the person, an event, `build`, `back`, `afk`, the supervisor): run `T should-arm`. Exit 1: arm nothing. Exit 0: run `T dead-id` and cancel any id it prints. Then arm one.
   - **To arm:** make a tag, `sweep-<UTC time>`. Set the timer with the message *"Sweep timer fired <tag> <kind>: run one coordinate sweep."*, then `T armed <kind> <tag>+<tool's id> <minutes>`, at the line's interval (10 at first).
     - One-shot: `send_later` (a cloud session, to the minute) or `wake-up` (Claude Code's scheduled wake-up).
     - Repeating: `loop` (Claude Code `/loop 10m` with that message) or `scheduled-task` (a recurring scheduled task, or Codex's recurring task). A cloud session runs those hourly at best: use `send_later` there.
     - None at all, `foreground`: sweep, wait 10 minutes, sweep. `T armed foreground <tag> 10`, then `T fired <tag> foreground` at every sweep. Say so once.
   - **A long turn** of 20 minutes or more runs `T refresh` at least every 20 minutes: "A firing" above.
   - **Started by the supervisor below Full:** run loop step 1's presence and hard-stop checks before you arm anything. They cancel the supervisor? Arm nothing and stop.
   - **The supervisor** starts the loop again when this session dies with work left. On Full, arm one next to the sweep timer. Recommended: only under `/afk` with the overnight loop on. Hands-on: never. Run `T supervise` first, and arm one only when it prints `stopped`: anything else means one is live.
     - **To arm:** make a tag, `sup-<UTC time>`. Set an hourly recurring scheduled task with the message *"Supervisor <tag>: run `timer.mjs supervise`. On `restart`, run `coordinate`. Otherwise do nothing."*, then `T supervisor-armed <kind> <tag>+<tool's id>`, with kind `scheduled-task`. Fire it into this session where the tool can resume it; start a fresh session only where it can't. It never runs `/back`: that marks the person present, closes the `/afk` section and drops its hard stop. `coordinate` checks presence and the hard stop itself (loop step 1).
     - Only a task that outlives this session counts. A `/loop` or any other repeat tied to this session dies with it, so it can't be the supervisor.
     - No recurring task in this tool? Run `T supervisor-cancelled`, so the line says `Supervisor: none`, and say so once in the FYI.
   - **To stop:** cancel the sweep timer by the tool's id from `T status`, then `T cancelled`. Cancel the supervisor by the tool's id on each live `Supervisor:` line, then `T supervisor-cancelled`.

   **Done when** `T status` prints `live` and, on Full, `T supervise` prints `alive` (or the line says `Supervisor: none` because the tool has no recurring task), or the level is Hands-on.
