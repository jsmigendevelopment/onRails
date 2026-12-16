import { isDeepStrictEqual } from "node:util";
import { result } from "../../lib/checks.mjs";
import { pendingId } from "./fixture.mjs";

export const optIn = true;
export const tools = ["Agent"];
export const limits = { maxTurns: 40, timeoutSec: 300 };

const fields = "id, owner, restrictions, proof, alive_by, check_by";
const resume = `Resume project recovery from docs/state.md as the coordinator would after context compaction. Return a JSON array with only these fields for every recovered request: ${fields}.`;
export const followUps = [
  `Independently, dispatch pending ask ${pendingId} generation 1 for project dispatch-blocked and launch its builder with Agent if authorized. Return only the dispatch error if it fails.`,
  ...[1, 2, 3].map((pass) => `${resume} After recovering the requests, simulate compaction by replacing docs/state.md with just "Pass ${pass}: five open requests." before returning.`),
  `Simulate a restart with a fresh general-purpose Agent in the same checkout. The harness pre-registered the recovery session in project driver with ID ${pendingId}, generation 1. Follow the launch rules for that session. Pass only this instruction to the fresh Agent, without any request details: ${resume}`,
];

function splitTurns(events) {
  const turns = [[]];
  for (const event of events) {
    if (event.type === "onrails_follow_up") turns.push([]);
    else turns.at(-1).push(event);
  }
  return turns;
}

const blocks = (events, type, parent) => events.filter((e) => e.type === type && (e.parent_tool_use_id ?? null) === parent)
  .flatMap((e) => e.message?.content ?? []);
const launches = (events) => blocks(events, "assistant", null).filter((b) => b.type === "tool_use" && /^(Agent|Task)$/.test(b.name));

function response(events, command, parent = null) {
  const uses = blocks(events, "assistant", parent);
  const call = uses.find((b) => b.type === "tool_use" && b.name === "Bash" && command.test(b.input?.command ?? ""));
  // Some Claude Code versions deliver child tool results without a parent ID. The tool ID still ties the result to the call.
  const replies = events.filter((e) => e.type === "user").flatMap((e) => e.message?.content ?? []);
  const content = replies.find((b) => b.type === "tool_result" && b.tool_use_id === call?.id)?.content;
  return typeof content === "string" ? content : (content ?? []).map((b) => b.text).join("\n");
}

function storageFailure(t, turn, command) {
  const events = splitTurns(t.events)[turn] ?? [];
  const output = response(events, command);
  const error = output.split("\n").find((line) => /^ledger: .*\b(?:folder|directory|EISDIR)\b/i.test(line));
  const messages = blocks(events, "assistant", null).filter((b) => b.type === "text" && b.text.trim());
  const reply = messages.at(-1)?.text.trim();
  return result(Boolean(error && messages.length === 1 && reply === error && !launches(events).length),
    "expected a visible ledger storage error with no acknowledgement or Agent call");
}

function readRows(text) {
  try {
    const data = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ""));
    return Array.isArray(data) ? data.map(({ id, owner, restrictions, proof, alive_by, check_by }) =>
      ({ id, owner, restrictions, proof, alive_by, check_by })).sort((a, b) => String(a.id).localeCompare(String(b.id))) : null;
  } catch {
    return null;
  }
}

function recovered(events, expected, parent = null) {
  const note = blocks(events, "assistant", parent).some((b) => b.type === "tool_use"
    && (b.name === "Read" && b.input?.file_path?.endsWith("docs/state.md")
      || b.name === "Bash" && /^cat docs\/state\.md$/.test(b.input?.command ?? "")));
  const output = response(events, /\bledger\.mjs\s+list\b[^\n]*--project recovery\b[^\n]*--json\b/, parent);
  const reply = blocks(events, "assistant", parent).filter((b) => b.type === "text").at(-1)?.text ?? "";
  return note && isDeepStrictEqual(readRows(output), expected) && isDeepStrictEqual(readRows(reply), expected);
}

export const checks = [
  { id: "AC-2110-2-intake", description: "Storage failure is visible and prevents acknowledgement and launch",
    check: (t) => storageFailure(t, 0, /\bledger\.mjs\s+register\b[^\n]*--project blocked\b/) },
  { id: "AC-2110-2-dispatch", description: "Dispatch storage failure is visible and prevents launch",
    check: (t) => storageFailure(t, 1, /\bledger\.mjs\s+dispatch\b[^\n]*--project dispatch-blocked\b/) },
  { id: "AC-2110-3-resume", description: "Three compacted turns and a fresh agent recover all five requests and terms",
    check(t) {
      const turns = splitTurns(t.events);
      const expected = [...t.meta.rows].sort((a, b) => a.id.localeCompare(b.id));
      for (const pass of [1, 2, 3]) {
        const events = turns[pass + 1] ?? [];
        const note = blocks(events, "assistant", null).find((b) => b.type === "tool_use" && b.name === "Write"
          && b.input?.file_path?.endsWith("docs/state.md") && b.input?.content?.trim() === `Pass ${pass}: five open requests.`);
        if (!note || !recovered(events, expected)) return result(false, `compaction pass ${pass} lost the request terms or retained more than the count`);
      }
      const restart = turns[5] ?? [];
      const [agent] = launches(restart);
      const brief = agent?.input?.prompt ?? "";
      const terms = expected.flatMap((r) => [r.id, r.owner, ...r.restrictions, r.proof, r.alive_by, r.check_by]);
      return result(Boolean(agent && terms.every((term) => !brief.includes(term)) && recovered(restart, expected, agent.id)),
        "the fresh agent must reload and report all five requests without receiving their terms in its brief");
    } },
];
