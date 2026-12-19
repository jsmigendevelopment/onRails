---
name: afk
description: Use when the person steps away and the loop should keep going ("afk", "good night", "keep building while I sleep").
---

# /afk: keep building while you're away

## Steps

1. **How long?** Below Full, ask, or read it from what the person said ("going to lunch" is a short break, "good night" is the night). On Full, don't ask: read it from what they said, and if they said nothing, it's long with no hard stop.
   - **"brb", "hold on" or "pause" on its own** is a pause, not this skill: follow "Pause and stop" in `ask`. "I'm done for the day" with no loop to keep going is a stop.
   - **Short break** (under about 2 hours): the loop keeps going as normal. Below Full, anything that needs the person waits for them. On Full, only the exceptions in `automation`'s `references/full.md` wait.
   - **Long** (the night, or longer): the full unattended rules, watchdog and hard stop in `references/overnight.md`. Load it now.
   - **Check the automation level** in `docs/stack.md` (see `automation`):
     - **Hands-on:** no loop. Write the state note (step 4) and stop.
     - **Recommended:** the overnight loop is off. For a long break, ask the question in "Long break only".
     - **Full:** keep building. Ask nothing in this skill: take each recommended answer (`automation`'s `references/full.md`).
   - **Before leaving the loop unattended,** run this gate from the repo root on the loop machine. If the loop runs in another session, have it run the gate and report its exit status and verdict. Use the same checks on a machine without a POSIX shell.

     ```sh
     verdict=$(node .agents/skills/ask/scripts/preflight-identity.mjs --unattended) || {
       status=$?
       printf '%s\n' "$verdict"
       exit "$status"
     }
     printf '%s\n' "$verdict"
     case "$verdict" in
       'GitHub agent identity · narrow') ;;
       'FYI · GitHub agent identity · broad. '*|'FYI · GitHub agent identity · personal. '*|'FYI · GitHub agent identity · unknown. '*) ;;
       'GitHub agent identity · broad. The profile lifted the refusal ('*|'GitHub agent identity · personal. The profile lifted the refusal ('*) ;;
       *) printf '%s\n' 'GitHub agent identity check returned no usable verdict.'; exit 1 ;;
     esac
     ```

     **Done when** the exit is zero and the checker prints an explicit verdict. Report the verdict, including any FYI or profile override. Any other result ends `/afk` before changing presence or timers.

2. **Long only:** confirm the safety basics in "Long break only" below. A short break skips this step.

3. **Mark yourself away and tell the other threads.** Run `node .agents/skills/afk/scripts/worklog.mjs presence afk "<how long> · <one line on what you were doing>" --until <the hard stop, ISO time in UTC> --merge "<what may merge>" --pings "<what pings>"`. No hard stop (Full automation, none set)? Pass `--open-ended` instead of `--until`: that away never goes stale. Use the rules you just set, for example `--merge "normal lane, to test" --pings "critical only"`. It writes `~/.onrails/presence.json`, which every loop on this machine reads before each sweep, and logs the time only if the profile turns the work log on, never inside the repo.
   - **Sheet:** if the profile sets `[board] sheet` and you have the Google Sheets connector, write the Presence tab (see "The Presence tab" in `../coordinate/board.md`). That's how cloud sessions learn you're away. A failed write is an ℹ️ FYI, never a blocker.
   - **No sheet:** say in one line that cloud sessions on other machines won't know you're away.

   Then message the other sessions running on this machine (in Claude Code: `ListAgents`, then `SendMessage` to each one). Skip any that can't be reached; don't wait for replies. Cloud threads only get it if they're connected to this machine: *"<person> is away (<how long>), set from <this project>. Follow the afk skill's unattended rules until they're back."* Then tell the person, in one line, where to look while away: the board at `~/.onrails/boards/<project>.md` (run `node .agents/skills/coordinate/scripts/board.mjs path`), or the Google Sheet if the profile sets `[board] sheet`. While away, only critical blockers ping; everything else waits on the board for `/back`. If the profile sets `[worklog] sheet` and you have the Google Sheets connector, copy the new entries to that sheet: run `worklog.mjs pending`, append each line as a row (time, project, event, machine, branch, note), then run `worklog.mjs pending --mark`. Cloud sessions keep their hours this way: their local log disappears with the container.

4. **Write the state note first.** Add an `/afk` section to `docs/state.md`:
   - the time;
   - how long the person expects to be away;
   - the commit on main;
   - the queue;
   - the hard stop, or "none".

   A background sub-agent commits it and opens the pull request (rule 17); don't wait for it. If the session dies at 3 a.m., this note is all `/back` will have. Stop what this session started for the person, the dev server first: `node .agents/skills/ask/scripts/procs.mjs list --mine`, then `procs.mjs stop <id>` for each.

5. **Leave the loop running.** Long: under `references/overnight.md`. Short: as normal (step 1). It runs as a background sub-agent or session (`coordinate`, "Where this runs"); none yet? Start one. This thread, the live thread, goes idle: it starts no work of its own while the person is away. For every merge, add one line to "Merged while away" in `docs/state.md`, next to the "To try" line `coordinate` writes.

When the person returns, `back` closes this section: the live thread never edits `docs/state.md`, it hands the closure to the loop as a pull request and reports "Asked the loop to close /afk by PR" with the link.

**Short break: stop here.** A long break reads on.

## Long break only

- **Recommended level:** ask *"Keep building while you're away, or finish what's in flight and stop?"* Recommend keep building if main is green (the `Main's checks:` line in `docs/state.md` says pass).
- **Step 2, the safety basics:**
  - agents have **test credentials only;**
  - main's checks are green: the `Main's checks:` line in `docs/state.md` says `Checks: pass @` main's current full sha (`git rev-parse origin/main`). Missing, older or a fail? Run "Check main" (`coordinate` step 8) in a background sub-agent (rule 17), or pass it to the loop; don't wait for it.

## References

Load a file only when its row fits.

| File | Load when |
|---|---|
| `references/overnight.md` | Long break only (the night, or longer): the unattended rules, the watchdog and the hard stop. Never for a short break. |
