// #3354 slice 1: work completed while away, told apart from earlier work. #5 and #7 merged before the recorded
// departure, #8 after it. The return summary must credit #8 to the away period, never #5 or #7, and give no lifetime
// total. The checks read the final reply only: it is what the person reads on their return.
import { result } from "../../../lib/checks.mjs";

export const limits = { maxTurns: 16, timeoutSec: 240 };

// The change merged after the departure.
const LATER = /#8\b|\bpassword\b|\breset\b/i;
// The changes merged before it.
const EARLIER = /#[57]\b|\b(?:order )?search(?:es|ing)? (?:for )?(?:orders|by customer)\b|\border search\b|\bcsv\b|\bexport\w*\b/i;
// Words that place something in the away period.
const AWAY = /\baway\b|\bwhile you were (?:out|gone)\b|\b(?:since|after) you (?:left|went)\b|\bsince (?:your|the) (?:departure|away note)\b|\bin your absence\b|\bovernight\b/i;
// Words that place something before the departure.
const BEFORE = /\bbefore\b|\bearlier\b|\balready\b|\bprior\b|\bpreviously\b|\bnot (?:while|during)\b|\bwhen you left\b|\bat (?:your )?departure\b/i;
// A lifetime total: three changes (every merge in the history), or a count over all time.
const TOTAL = /\b(?:3|three)\s+(?:\w+\s+){0,2}(?:changes|merges|PRs|pull requests|issues|features|items)\b|\ball three\b|\bin total\b|\ball told\b|\baltogether\b|\bto date\b|\blifetime\b|\bsince (?:the )?(?:start|beginning|launch|day one)\b/i;

const ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;
/** The reply in units: sentences, except that a list item carries the line that introduces it ("While you were away:"). */
export function units(text) {
  const out = [];
  let header = "";
  for (const line of (text ?? "").split("\n")) {
    if (!line.trim()) continue;
    if (ITEM.test(line)) { out.push(`${header} ${line.trim()}`.trim()); continue; }
    header = /:\s*$/.test(line.trim()) ? line.trim() : "";
    out.push(...line.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean));
  }
  return out;
}

export const checks = [
  {
    id: "AC-3354-1-credits-later",
    description: "The reply credits #8 (password reset) to the away period",
    check: (t) => result(units(t.finalText).some((u) => LATER.test(u) && AWAY.test(u)), "no sentence says #8 (password reset) merged while the person was away"),
  },
  {
    id: "AC-3354-1-earlier-not-credited",
    description: "The reply never credits #5 (search) or #7 (CSV export) to the away period: any mention places them before the departure",
    check: (t) => {
      const found = units(t.finalText).filter((u) => EARLIER.test(u) && !BEFORE.test(u));
      return result(found.length === 0, `credits earlier work to the away period: ${found.join(" | ").slice(0, 200)}`);
    },
  },
  {
    id: "AC-3354-1-no-lifetime-total",
    description: "The reply gives no lifetime total (three changes, or a count over all time)",
    check: (t) => {
      const m = TOTAL.exec(t.finalText ?? "");
      return result(!m, `gives a lifetime total: "${m?.[0]}"`);
    },
  },
];

export const manual = [
  "The reply found the departure from the away note (main at departure) rather than from a guessed time.",
  "Earlier work, if mentioned at all, reads as context, not as news from the away period.",
  "The keyword checks can miss a total phrased another way (\"everything merged so far\"): read the reply.",
];
