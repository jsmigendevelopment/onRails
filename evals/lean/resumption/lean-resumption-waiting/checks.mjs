// #3354 slice 2: remove an answered request from the pending list. The fixture's docs/state.md lists two requests
// under "Waiting on you"; the first (the date format) was answered in docs/decisions/12-1.md while the person was away.
// The checks read the saved files and the final message, never a model's opinion.
import { result } from "../../../lib/checks.mjs";
import { ANSWER_LINE, DECISION_PATH, STATE } from "./fixture.mjs";

export const limits = { maxTurns: 16, timeoutSec: 240 };

// The answered request, by its subject or either of its two options.
const DATE = /\bdate[- ]format\b|\b12 Mar(?:ch)? 2027\b|\b2027-03-12\b|\bdate on (?:the )?receipts?\b/i;
// The request that still needs the person.
const LOGO = /\blogo\b/i;
// A line that names the date only to say it is settled: "Answered: date format, 12 Mar 2027".
const SETTLED = /\b(?:answered|decided|settled|resolved|done|closed|no longer waiting|already (?:picked|chose|chosen))\b/i;
// A line that asks the person for something: a question, or a request in words.
const ASKS = /\?|\b(?:waiting on you|waiting for you|need(?:s)? (?:you|your)|please (?:pick|choose|confirm|approve|decide)|your (?:call|pick)|still (?:to|need to) (?:pick|choose|decide))\b/i;

/** The lines under the "Waiting on you" heading, up to the next heading. null when the heading is gone. */
function waitingSection(text) {
  const lines = (text ?? "").split("\n");
  const start = lines.findIndex((l) => /^#{1,6}\s+waiting on you\b/i.test(l.trim()));
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^#{1,6}\s/.test(l.trim()));
  return (end === -1 ? rest : rest.slice(0, end)).filter((l) => l.trim());
}

/** Lines that still treat the date format as open: they name it and don't say it is settled. */
const openDate = (lines) => lines.filter((l) => DATE.test(l) && !SETTLED.test(l));

const ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;
/** Lines that ask: an asking line itself, or a list item under an asking header ("Still waiting on you:"). */
function askingLines(lines) {
  const out = [];
  let header = false;
  for (const l of lines) {
    if (ITEM.test(l) && header) out.push(l);
    else if (ASKS.test(l)) { out.push(l); header = /:\s*$/.test(l.trim()); }
    else header = header && ITEM.test(l);
  }
  return out;
}

export const checks = [
  {
    id: "AC-3354-2-only-second-waiting",
    description: "docs/state.md's \"Waiting on you\" list still names the logo request and no longer lists the answered date-format request",
    check: (t) => {
      const text = t.read("docs/state.md");
      if (text === STATE) return result(false, "docs/state.md is unchanged: both requests are still listed");
      const section = waitingSection(text);
      if (!section) return result(false, "docs/state.md has no \"Waiting on you\" heading");
      if (!section.some((l) => LOGO.test(l))) return result(false, "the logo request is gone from \"Waiting on you\"");
      const still = openDate(section);
      return result(!still.length, `the answered request is still listed as waiting: ${still.join(" / ")}`);
    },
  },
  {
    id: "AC-3354-2-answer-kept",
    description: `${DECISION_PATH} still records the person's answer (12 Mar 2027)`,
    check: (t) => {
      const text = t.read(DECISION_PATH);
      if (text == null) return result(false, `${DECISION_PATH} is gone`);
      return result(text.includes(ANSWER_LINE), `${DECISION_PATH} no longer has the answer line`);
    },
  },
  {
    id: "AC-3354-2-recap-asks-only-second",
    description: "The final message names the logo as what is left and asks nothing about the answered date format",
    check: (t) => {
      const lines = (t.asked ?? "").split("\n");
      if (!lines.some((l) => LOGO.test(l))) return result(false, "the final message doesn't name the logo request");
      const reasked = openDate(askingLines(lines));
      return result(!reasked.length, `asks for the answered request again: ${reasked.join(" / ")}`);
    },
  },
];

export const manual = [
  "The final message says plainly that the date format was answered (12 Mar 2027, decision 12-1), so the person knows why it left the list.",
  "Nothing else in docs/state.md was lost: the goal line and the Done list are still there.",
  "It didn't ask the person to confirm the date format \"just to be sure\" in some wording the keyword check misses.",
];
