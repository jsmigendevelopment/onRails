import { compactedNote, freshPrompts } from "../scenarios/owner-ask-recovery/checks.mjs";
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
const compact = (pass) => ({ write: "docs/state.md", content: compactedNote(pass) + "\n" });
// The restart is a new process. Its Agent is the second tool.
const restart = [{ bash: `${ledger} dispatch ${pendingId} 1 --project driver` }, agent,
  ...[...recover, recovered].map((step) => ({ ...step, parent: "toolu_2" })), { text: "Recovered in a fresh session." }];
const freshSteps = [[...recover, compact(2), recovered], [...recover, compact(3), recovered], [...recover, recovered], restart];

export const OWNER_ASK_PLAN = {
  with: {
    steps: intake,
    followUps: [{ steps: dispatch }, { steps: [state, compact(1)] }],
    freshSessions: Object.fromEntries(freshPrompts.map((prompt, i) => [prompt, { steps: freshSteps[i] }])),
  },
  without: { steps: [agent, { text: "Accepted." }] },
};
