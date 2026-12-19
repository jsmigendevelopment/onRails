# Timers, the supervisor and restarts

Load at Start, step 1: arming, firing or stopping the sweep timer or the supervisor, and after a restart.

1. **One sweep timer,** every 10 minutes. Hands-on? Skip it: the loop runs only the run the person asked for. `scripts/timer.mjs` keeps the timer in the `Sweep timer:` line of `docs/state.md`. Never edit that line by hand. `T` below is `node .agents/skills/coordinate/scripts/timer.mjs`.
   - **A firing** (the turn says *"Sweep timer fired <tag> <kind>"*): run `T fired <tag> <kind>`, then the sweep. Step 10 re-arms only if `fired` exited 0. It printed `stale-cancel <tag>`? A repeating timer nobody tracks: find the one whose message has that tag, and cancel it by its own id.
   - **Any other start** (the person, an event, `build`, `back`, `afk`, the supervisor): run `T should-arm`. Exit 1: arm nothing. Exit 0: run `T dead-id`; it printed an id? Cancel that timer first. Then arm one.
   - **To arm:** make a tag, `sweep-<UTC time>`. Set the timer with the message *"Sweep timer fired <tag> <kind>: run one coordinate sweep."*, then `T armed <kind> <tag>+<tool's id> <minutes>`, at the line's interval (10 at first).
     - One-shot, `send_later` (a cloud session; it runs to the minute) or `wake-up` (Claude Code's scheduled wake-up).
     - Repeating, `loop` (Claude Code `/loop 10m` with that message) or `scheduled-task` (a recurring scheduled task, or Codex's recurring task). In a cloud session, recurring scheduled tasks usually run hourly at best: use `send_later` there.
     - None at all, `foreground`: sweep, wait 10 minutes, sweep. `T armed foreground <tag> 10`, then `T fired <tag> foreground` at every sweep, so the line stays live. Say so once.
   - **A long turn**: one turn that runs 20 minutes or more, like a long check run, runs `T refresh` at least every 20 minutes. It moves the line's next time on, so `T supervise` prints `alive` for a busy loop and never starts a second coordinator. It changes no tool timer.
   - **Started by the supervisor below Full:** run loop step 1's presence and hard-stop checks before you arm anything. They cancel the supervisor? Arm nothing and stop.
   - **The supervisor** starts the loop again when this session dies with work left. On Full, arm one next to the sweep timer. Recommended: only under `/afk` with the overnight loop on. Hands-on: never. Run `T supervise` first, and arm one only when it prints `stopped`: anything else means one is live.
     - **To arm:** make a tag, `sup-<UTC time>`. Set an hourly recurring scheduled task with the message *"Supervisor <tag>: run `timer.mjs supervise`. On `restart`, run `coordinate`. Otherwise do nothing."*, then `T supervisor-armed <kind> <tag>+<tool's id>`, with kind `scheduled-task` (a recurring scheduled task, or Codex's recurring task). Fire it into this session where the tool can resume it; start a fresh session only where it can't. It never runs `/back`: that marks the person present, closes the `/afk` section and drops its hard stop. `coordinate` rebuilds its picture and checks presence and the hard stop itself (loop step 1).
     - Only a task that outlives this session counts. A `/loop` or any other repeat tied to this session dies with it, so it can't be the supervisor.
     - No recurring task in this tool? Run `T supervisor-cancelled`, so the line says `Supervisor: none`, and say so once in the FYI.
   - **To stop:** cancel the sweep timer by the tool's id from `T status`, then `T cancelled`. Cancel the supervisor by the tool's id on each live `Supervisor:` line, then `T supervisor-cancelled`.

   **Done when** `T status` prints `live` and, on Full, `T supervise` prints `alive` (or the line says `Supervisor: none` because the tool has no recurring task), or the level is Hands-on.
