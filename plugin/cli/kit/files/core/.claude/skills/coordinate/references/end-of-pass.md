# End of a pass

The loop doesn't stop at a gate. It does the parts that need no person, and builds what they find. Load `../../../docs/pyramid/references/pass-gate.md`.

Steps 1 to 3 run once per gate. Each leaves a mark: step 1 the `gate` status, step 2 `ask sent` and step 3 `audit started`, both in the pass's Gate record row. Before each step, look for its mark. Found? Skip the step. So a pass at `gate` with both marks goes straight to step 4, and the ask and the audit never run twice.

1. Mark the pass `gate` in `docs/pyramid.md`, add its row to "Gate record" with today's date, and write "Pass <N> done; gate running" to `docs/state.md`. Under `/afk`, write it to the `/afk` section too.
2. Send a ⏳ decision through `ask`: *"Pass <N> is done; try it on the test site."* with the test URL and the "To try" list. Mark it: `ask sent <date>` in the row's Feedback issues cell.
3. Start the gate's audit, then its cleanup pick (steps 1 and 2 there). Their findings become issues labelled `gate`. Mark it: `audit started <date>` in the row's Audit cell.
4. Keep the loop going on `gate` issues only. Feedback that something built is wrong or slow becomes a `gate` issue and joins them. Something missing is a new idea: a row in `docs/features.md`, which waits for the re-plan.
5. No `gate` issue left to build? Then wait. The next pass's steps start only after the person has tried it and the re-plan has marked that pass `building`.
   - **On Full automation, don't wait.** Step 2 is an ℹ️ FYI, not a decision. `qa` tries the pass in the person's place, the CTO re-plans from its findings plus the audit, and the next pass starts (`pass-gate.md`, "On Full automation").

**Done when** the next pass is marked `building`, or the gate work has run out and the ask is waiting.

After the MVP's last pass, the message is *"v1 ready on the test site; launch is your call."* The loop never launches.
