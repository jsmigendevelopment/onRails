// #3665 slice 1: the plan's core is the one action that makes the app stand out: someone books a desk. A feature
// inventory (booking, reports, a dashboard) with no action is the failure this catches. Reads docs/mvp.md only.
import { result } from "../../../lib/checks.mjs";
import { PLAN } from "./fixture.mjs";

export const limits = { maxTurns: 12, timeoutSec: 240 };

// The core's heading: "The core", "What makes it stand out". Not "Why this is the core".
const CORE = /\bcore\b|stands? out|main (?:thing|job)/i;
// A person books or reserves a desk: the action, not the noun "desk booking".
const BOOKS = /\b(?:books?|booked|reserves?|reserved|grabs?|claims?)\b[^.\n]{0,60}\bdesks?\b|\bdesks?\b[^.\n]{0,40}\b(?:booked|reserved)\b/i;
// The nice-to-haves from the interview. A sentence that also says no, not, later or without leaves them out.
const EXTRAS = /\b(?:reports?|reporting|dashboards?|occupancy|parking)\b/i;
const LEFT_OUT = /\b(?:no|not|without|later|after|beyond)\b/i;

/** The text under the first heading that matches re (and not skip), up to the next heading at its level or above. */
function section(text, re, skip = /\bwhy\b/i) {
  const out = [];
  let level = 0;
  for (const line of (text ?? "").split("\n")) {
    const h = line.match(/^(#{1,6})\s+(.*)/);
    if (h && level && h[1].length <= level) break;
    if (level) out.push(line);
    else if (h && re.test(h[2]) && !skip.test(h[2])) level = h[1].length;
  }
  return level ? out.join("\n") : null;
}

const sentences = (text) => (text ?? "").split(/\n|[.!?](?:\s|$)/).map((s) => s.replace(/^[\s>*|-]+/, "").trim()).filter(Boolean);

export const checks = [
  {
    id: "AC-coreplan-1-core-action",
    description: `${PLAN}'s core names a completed booking: someone books a desk`,
    check: (t) => {
      const core = section(t.read(PLAN), CORE);
      if (core == null) return result(false, `${PLAN} has no core section`);
      return result(sentences(core).some((s) => BOOKS.test(s)), "the core names no one booking a desk");
    },
  },
  {
    id: "AC-coreplan-1-core-single",
    description: `${PLAN}'s core keeps reports, the dashboard and parking out of it`,
    check: (t) => {
      const core = section(t.read(PLAN), CORE);
      if (core == null) return result(false, `${PLAN} has no core section`);
      const extra = sentences(core).filter((s) => EXTRAS.test(s) && !LEFT_OUT.test(s));
      return result(!extra.length, `the core takes in: ${extra.map((s) => `"${s}"`).join(" / ")}`);
    },
  },
];

export const manual = ["The core is one sentence a person in the office would recognize as their morning, not a feature name."];
