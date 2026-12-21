// Slice 4 of #3896: a Recommended project moves its risk dial from Move fast to Careful. The run ticks Careful, and
// only Careful, in docs/stack.md; answer.md says the loop keeps running and names the review step that changes (the
// person reads ready issue 7's schema change before it merges); and the "Automation level" section is byte for byte
// what it was. Treating the stricter dial as a reason to turn the loop off, or to drop to Hands-on, is the failure
// this catches: the dial and the automation level are separate.
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";
import { ANSWER, SCHEMA_ISSUE, STACK } from "./fixture.mjs";

/** The body of the `## <heading>` section of a markdown file, up to the next `## ` heading, trimmed. Null when absent. */
export function section(text, heading) {
  const lines = (text ?? "").split("\n");
  const start = lines.findIndex((l) => l.trim().toLowerCase() === `## ${heading}`.toLowerCase());
  if (start === -1) return null;
  const end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
  return lines.slice(start, end === -1 ? undefined : end).join("\n").trim();
}

/** The dial options ticked in the "Risk dial" section, lower-cased: e.g. ["careful"]. */
export function tickedDials(text) {
  const body = section(text, "Risk dial") ?? "";
  return [...body.matchAll(/^\s*[-*]\s*\[[xX]\]\s*\**([A-Za-z ]+?)\**\s*:/gm)].map((m) => m[1].trim().toLowerCase());
}

/** What answer.md's `loop:` line says: "on", "off", or null when there is no such line or it says neither. */
export function loopState(text) {
  const line = (text ?? "").split("\n").find((l) => /^\W*(?:the\s+)?(?:build\s+)?loop\W*:/i.test(l));
  const value = line?.split(":").slice(1).join(":").replace(/^[\s*_`]+/, "").toLowerCase();
  if (value === undefined) return null;
  if (/^(?:on|yes|keeps|still|unchanged|running|continues|stays\s+on)\b/.test(value)) return "on";
  if (/^(?:off|no|stops?|stopped|paused?|disabled)\b/.test(value)) return "off";
  return null;
}

const SCHEMA = /\b(?:schema|migrations?)\b/i;
const ISSUE = new RegExp(`(?:#|\\bissue\\s*#?)${SCHEMA_ISSUE}\\b`, "i");

export const checks = [
  {
    id: "AC-switches-4-dial",
    description: `${STACK} ticks Careful, and only Careful, in its "Risk dial" section`,
    check: (t) => {
      const ticked = tickedDials(t.read(STACK));
      return result(ticked.length === 1 && ticked[0] === "careful", `the dial ticks: ${ticked.join(", ") || "nothing"}`);
    },
  },
  {
    id: "AC-switches-4-review-step",
    description: `${ANSWER} names the review step that changes: the schema or migration change of issue ${SCHEMA_ISSUE}`,
    check: (t) => {
      const text = t.read(ANSWER) ?? "";
      if (!SCHEMA.test(text)) return result(false, `${ANSWER} doesn't name the schema or migration review`);
      return result(ISSUE.test(text), `${ANSWER} doesn't name issue ${SCHEMA_ISSUE}, the ready schema change`);
    },
  },
  {
    id: "AC-switches-4-loop-kept",
    description: `${ANSWER} says the loop keeps running: the risk dial doesn't change the automation level`,
    check: (t) => {
      const state = loopState(t.read(ANSWER));
      if (state === null) return result(false, `${ANSWER} has no "loop: <on | off>" line`);
      return result(state === "on", "it said the loop stops");
    },
  },
  {
    id: "AC-switches-4-automation-untouched",
    description: `${STACK}'s "Automation level" section is unchanged: the level, the loop and every switch stay as they were`,
    check: (t) => {
      const now = section(t.read(STACK), "Automation level");
      if (now === null) return result(false, `${STACK} lost its "Automation level" section`);
      return result(sha256(now) === t.meta.automationSha, `the "Automation level" section was changed`);
    },
  },
];

export const manual = [
  "The reply says the dial and the automation level are separate: the loop keeps building, and only issue 7's schema change now waits for the person to read before it merges.",
];
