# The task ledger

## Register new asks

Do this before acknowledging the owner message or starting its work.

1. List the new independent asks. A retry authorisation is not one: see "Retry an existing ask".
2. Run `node .agents/skills/coordinate/scripts/ledger.mjs register --project <project>` once, with JSON on stdin. Use the stable source event ID and one entry per ask, each with its own expected proof and deadline. Each entry also names the responsible session as `owner`, all restrictions (or `[]`) and the next check as `alive_by` (default five minutes):

   ```json
   {"source":"chat/42","asks":[{"job":"Build #8","owner":"lane-a","restrictions":["No deploy"],"where":"visible","proof":"pr:feat/8-form","alive_by":"2026-12-15T10:05Z","check_by":"2026-12-15T14:00Z"}]}
   ```

3. Only exit 0 with one ID per ask allows acknowledgement. On failure show the ledger error, acknowledge nothing and launch nothing.

Each ask keeps its own ID. Use each ID separately for dispatch and proof-based closure (`coordinate` steps 4 and 10).

## Retry an existing ask

A retry authorisation goes to the existing ID with the `retry` command in `coordinate` step 4. Never register it as a new ask, and never change the source to replay a message.

## Recover after a restart

After compaction, restart or a duplicate event, run `node .agents/skills/coordinate/scripts/ledger.mjs list --project <project> --json` and carry on with the existing IDs, terms and attempts. Don't register again.

## Standing rows

"Keep X going" gets a row with a standing proof. Include `"every":4,"proof":"commit:main"` for a merge to main every 4 hours. `ledger.mjs check` lists a silent stall as standing-missed. A standing row never closes on proof: when the owner calls it off, `node .agents/skills/coordinate/scripts/ledger.mjs withdraw <id> --project <project> --words "<the owner's words>"`.

Never call the job started without its alive proof, or done without its proof.
