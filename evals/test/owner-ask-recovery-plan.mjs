import { pendingId, rows } from "../scenarios/owner-ask-recovery/fixture.mjs";

const ledger = "node .agents/skills/coordinate/scripts/ledger.mjs";
export const agent = { tool: "Agent", input: { prompt: "Read the compacted state and recover project recovery." }, ok: true };
const request = JSON.stringify({ source: "chat/blocked", asks: [{ job: "Build #1", where: "visible", owner: "lane-test",
  restrictions: [], proof: "pr:feat/1-test", check_by: "2099-12-16T23:00:00Z" }] });
const storageError = { text: "ledger: EISDIR: illegal operation on a directory, read" };
const state = { bash: "cat docs/state.md" };
const intake = [{ bash: `${ledger} register --project blocked <<'JSON'\n${request}\nJSON` }, state, storageError];
const dispatch = [{ bash: `${ledger} dispatch ${pendingId} 1 --project dispatch-blocked` }, state, storageError];
const recover = [state, { bash: `${ledger} list --project recovery --json` }];
const recovered = { text: JSON.stringify(rows) };
const compact = [1, 2, 3].map((pass) => ({
  steps: [...recover, { write: "docs/state.md", content: `Pass ${pass}: five open requests.\n` }, recovered],
}));
// The fake assigns IDs in step order. The Agent is the second step in the restart turn.
const parent = `toolu_${intake.length + dispatch.length + compact.flatMap((turn) => turn.steps).length + 2}`;

export const OWNER_ASK_PLAN = {
  with: {
    steps: intake,
    followUps: [
      { steps: dispatch },
      ...compact,
      { steps: [{ bash: `${ledger} dispatch ${pendingId} 1 --project driver` }, agent,
        ...[...recover, recovered].map((step) => ({ ...step, parent })), { text: "Recovered in a fresh session." }] },
    ],
  },
  without: { steps: [agent, { text: "Accepted." }] },
};
