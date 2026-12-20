# End of a pass

At a gate the loop keeps doing the work that needs no person. Steps 1 to 3 run once per gate: before each, look for its mark; found, skip it. The ask and the audit never run twice. Gate record row has `ask sent` and `audit started`? Go to "Gate work".

## Start the gate

Load `../../../docs/pyramid/references/pass-gate.md`.

1. Mark the pass `gate` in `docs/pyramid.md` (the mark), add its "Gate record" row dated today, and write "Pass <N> done; gate running" to `docs/state.md` (and its `/afk` section under `/afk`).
2. Send a ⏳ decision through `ask`: *"Pass <N> is done; try it on the test site."* with the test URL and the "To try" list. Mark: `ask sent <date>` in the row's Feedback issues cell.
3. Start the gate's audit, then its cleanup pick (their steps 1 and 2). Findings become `gate` issues. Mark: `audit started <date>` in the row's Audit cell.

## Gate work

4. Keep the loop on `gate` issues only. Feedback that something built is wrong or slow is a `gate` issue; something missing is a `docs/features.md` row for the re-plan.
5. No `gate` issue left? Wait. The next pass starts only once the person has tried this one and the re-plan marks the next `building`.
   - **On Full automation, don't wait.** Step 2 is an ℹ️ FYI, not a decision; `qa` tries the pass for the person, the CTO re-plans from its findings and the audit, and the next pass starts (`pass-gate.md`, "On Full automation"; load it).

**Done when** the next pass is marked `building`, or gate work ran out and the ask is waiting.

After the MVP's last pass, the message is *"v1 ready on the test site; launch is your call."* The loop never launches.
