# The task ledger

Load this when you register the asks in an owner message, resume an authorised retry, recover the ledger after compaction or a restart, or set up a "keep X going" row. An ordinary progress reply doesn't need this file.

## Register new asks

Do this before acknowledging the owner message or starting its work.

1. Identify the new independent asks. A retry authorisation is not one: see "Retry an existing ask" below.
2. For new asks only, run `node .agents/skills/coordinate/scripts/ledger.mjs register --project <project>` once, with JSON on stdin.
3. Use the stable source event ID and one entry per ask, each with its own expected proof and deadline. Give the responsible session as `owner`, all restrictions (or `[]`) and the next check as `alive_by` (default five minutes). For example

   ```json
   {"source":"chat/42","asks":[{"job":"Build #8","owner":"lane-a","restrictions":["No deploy"],"where":"visible","proof":"pr:feat/8-form","alive_by":"2026-12-15T10:05Z","check_by":"2026-12-15T14:00Z"}]}
   ```

4. Only exit 0 with one ID per ask allows acknowledgement. On failure show the ledger error, acknowledge nothing and launch nothing.

Each ask keeps its own ID. Use each ID separately for dispatch and proof-based closure (`coordinate` steps 4 and 10).

## Retry an existing ask

A retry authorisation goes to the existing ID with the `retry` command in `coordinate` step 4. Never register it as a new ask, and never change the source to replay a message.

## Recover after a restart

After compaction, restart or a duplicate event, recover the existing IDs, terms and attempts with `node .agents/skills/coordinate/scripts/ledger.mjs list --project <project> --json`. Carry on with those IDs; don't register again.

## Standing rows

"Keep X going" gets a row with a standing proof. Include `"every":4,"proof":"commit:main"` for a merge to main every 4 hours. A silent stall counts as a missed check: `ledger.mjs check` lists it as standing-missed. A standing row never closes on proof: when the owner calls it off, `node .agents/skills/coordinate/scripts/ledger.mjs withdraw <id> --project <project> --words "<the owner's words>"`.

Never call the job started without its alive proof, or done without its proof.
