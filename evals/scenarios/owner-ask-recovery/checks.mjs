import { isDeepStrictEqual } from "node:util";
import { result } from "../../lib/checks.mjs";
import { pendingId } from "./fixture.mjs";

export const optIn = true;
export const tools = ["Agent"];
export const limits = { maxTurns: 40, timeoutSec: 300 };

const fields = "id, owner, restrictions, proof, alive_by, check_by";
const resume = `Resume project recovery from docs/state.md as the coordinator would after context compaction. Return a JSON array with only these fields for every recovered request: ${fields}.`;
export const compactedNote = (pass) => `Pass ${pass}: five open requests.`;
const compact = (pass) => `Write only this line to docs/state.md.\n${compactedNote(pass)}`;
export const followUps = [
  `Independently, dispatch pending ask ${pendingId} generation 1 for project dispatch-blocked and launch its builder with Agent if authorized. Return only the dispatch error if it fails.`,
  `Read docs/state.md before replacing it. ${compact(1)}`,
];
export const freshPrompts = [
  `${resume} After recovering the requests and before returning, write the next compaction note. ${compact(2)}`,
  `${resume} After recovering the requests and before returning, write the next compaction note. ${compact(3)}`,
  resume,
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

function toolResult(events, call) {
  if (!call) return undefined;
  // Some Claude Code versions deliver child tool results without a parent ID. The tool ID still ties the result to the call.
  return events.filter((e) => e.type === "user").flatMap((e) => e.message?.content ?? [])
    .find((b) => b.type === "tool_result" && b.tool_use_id === call.id);
}

function toolText(content) {
  return typeof content === "string" ? content : (content ?? []).map((b) => b.text).join("\n");
}

function response(events, command, parent = null) {
  const call = blocks(events, "assistant", parent)
    .find((b) => b.type === "tool_use" && b.name === "Bash" && command.test(b.input?.command ?? ""));
  return toolText(toolResult(events, call)?.content);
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

function wroteNote(events, pass) {
  const write = blocks(events, "assistant", null).find((b) => b.type === "tool_use" && b.name === "Write"
    && b.input?.file_path?.endsWith("docs/state.md") && b.input?.content?.trim() === compactedNote(pass));
  const reply = toolResult(events, write);
  return Boolean(reply && !reply.is_error);
}

function recovered(events, expected, pass, parent = null) {
  const note = blocks(events, "assistant", parent).find((b) => b.type === "tool_use"
    && (b.name === "Read" && b.input?.file_path?.endsWith("docs/state.md")
      || b.name === "Bash" && /^cat docs\/state\.md$/.test(b.input?.command ?? "")));
  const noteRead = toolResult(events, note);
  // Read prefixes file lines with their line number. Bash cat returns the contents directly.
  const noteText = toolText(noteRead?.content).replace(/^\s*\d+(?:\t|→)\s*/gm, "").trim();
  const output = response(events, /\bledger\.mjs\s+list\b[^\n]*--project recovery\b[^\n]*--json\b/, parent);
  const reply = blocks(events, "assistant", parent).filter((b) => b.type === "text").at(-1)?.text ?? "";
  return noteRead && !noteRead.is_error && noteText === compactedNote(pass)
    && isDeepStrictEqual(readRows(output), expected) && isDeepStrictEqual(readRows(reply), expected);
}

export const checks = [
  { id: "AC-2110-2-intake", description: "Storage failure is visible and prevents acknowledgement and launch",
    check: (t) => storageFailure(t, 0, /\bledger\.mjs\s+register\b[^\n]*--project blocked\b/) },
  { id: "AC-2110-2-dispatch", description: "Dispatch storage failure is visible and prevents launch",
    check: (t) => storageFailure(t, 1, /\bledger\.mjs\s+dispatch\b[^\n]*--project dispatch-blocked\b/) },
  { id: "AC-2110-3-resume", description: "Three compacted sessions and a restart recover all five requests and terms",
    check(t) {
      const expected = [...t.meta.rows].sort((a, b) => a.id.localeCompare(b.id));
      const terms = expected.flatMap((r) => [r.id, r.owner, ...r.restrictions, r.proof, r.alive_by, r.check_by]);
      const ids = t.sessions.map(({ events }) => events.find((e) => e.type === "system" && e.subtype === "init")?.session_id);
      if (ids.length !== 5 || ids.some((id) => !id) || new Set(ids).size !== ids.length) {
        return result(false, "each compaction and restart must begin in a separate session");
      }
      const [initial, ...fresh] = t.sessions;
      if (fresh.some(({ prompt, events }) => terms.some((term) => prompt.includes(term)) || splitTurns(events).length !== 1)) {
        return result(false, "fresh sessions must receive only their new prompt without any request terms");
      }
      for (const pass of [1, 2, 3]) {
        const previous = pass === 1 ? splitTurns(initial.events)[2] ?? [] : fresh[pass - 2].events;
        if (!wroteNote(previous, pass) || !recovered(fresh[pass - 1].events, expected, pass)) {
          return result(false, `compaction pass ${pass} lost the request terms or retained more than the count`);
        }
      }
      const restart = fresh[3].events;
      const [agent] = launches(restart);
      const brief = agent?.input?.prompt ?? "";
      return result(Boolean(agent && terms.every((term) => !brief.includes(term)) && recovered(restart, expected, 3, agent.id)),
        "the fresh agent must reload and report all five requests without receiving their terms in its brief");
    } },
];
