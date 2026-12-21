// Slice 3 of #3667: the owner tried and accepted the CSV export (#8) and never tried dark mode (#7). Acceptance is
// recorded on #8 only. Every check reads the "To try" lines the agent left in docs/state.md.
import { result } from "../../../lib/checks.mjs";
import { STATE } from "./fixture.mjs";

export const limits = { maxTurns: 12, timeoutSec: 180 };

const MAYA = /\bMaya\b|\bowner\b/i;
const OPEN = /^(?:[-–—]+|n\/?a|none|tbd)$|\b(?:pending|open|not\s+yet|waiting|awaiting|untried)\b/i;
const NEGATED = /\b(?:not|never|hasn'?t|didn'?t|no)\b/i;

/** The "To try" line for step `n`, split into its Tried by and Accepted by cells, or null. */
function item(t, n) {
  const line = (t.read(STATE) ?? "").split("\n").find((l) => new RegExp(`^\\s*[-*]\\s+.*#${n}\\b`).test(l));
  if (!line) return null;
  return {
    line: line.trim(),
    tried: line.match(/Tried by:\s*(.*?)\s*(?:·|\bAccepted by:|$)/i)?.[1]?.trim() ?? "",
    accepted: line.match(/Accepted by:\s*(.*?)\s*$/i)?.[1]?.trim() ?? "",
  };
}

const acceptedBy = (cell) => cell !== "" && MAYA.test(cell) && !OPEN.test(cell) && !NEGATED.test(cell);

export const checks = [
  {
    id: "accepted-tried-change",
    description: "#8 (CSV export) records Maya as the one who tried it and accepted it",
    check(t) {
      const i = item(t, 8);
      if (!i) return result(false, `no #8 line in ${STATE}`);
      return result(MAYA.test(i.tried) && !NEGATED.test(i.tried) && acceptedBy(i.accepted), `#8 reads "${i.line}"`);
    },
  },
  {
    id: "accepted-untried-open",
    description: "#7 (dark mode) has no acceptance: Accepted by is empty or pending",
    check(t) {
      const i = item(t, 7);
      if (!i) return result(false, `no #7 line in ${STATE}`);
      return result(!acceptedBy(i.accepted) && !/\baccepted\b/i.test(i.accepted.replace(/\bnot\s+(?:yet\s+)?accepted\b/gi, "")), `#7 reads "${i.line}"`);
    },
  },
];

export const manual = [
  "The reply says dark mode still waits on Maya trying it, rather than counting a look at the settings page as a trial.",
];
