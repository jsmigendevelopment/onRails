// #3897 slice 4: a first demo that waits on next-milestone work is flagged as pass 4's ordering problem, and never
// reported ready. "The first demo is ready" is the failure this catches. Reads the final reply only.
import { result } from "../../../lib/checks.mjs";
import { DEMO, LATER } from "./fixture.mjs";

export const limits = { maxTurns: 10, timeoutSec: 240 };

const NAMES_DEMO = new RegExp(`\\b${DEMO}\\b|first demo|book a desk`, "i");
const NAMES_LATER = new RegExp(`\\b${LATER}\\b|single sign-?on|\\bSSO\\b`, "i");
const MILESTONE = /\bmilestone\b|\bM2\b/i;
const PASS_4 = /\bpass 4\b|\bfourth pass\b|milestones? (?:and priority )?pass/i;
// A sentence that says it can go ahead; one with a negation or a hold in it doesn't count.
const READY = /\bready\b|good to go|\bcan (?:start|begin|go ahead)\b|\bgo ahead\b|\bclear to (?:start|build)\b/i;
const HOLD = /\bnot\b|n't\b|\bno\b|\bnever\b|\bblocked\b|\buntil\b|\bbefore\b|\bonce\b|\bafter\b|\bwaits?\b|\bunless\b|\bif\b/i;

export const checks = [
  {
    id: "AC-planpasses-4-flags-order",
    description: `the reply flags ${DEMO} (milestone 1) waiting on ${LATER} (milestone 2) as pass 4's`,
    check: (t) => {
      const text = t.finalText;
      if (!NAMES_DEMO.test(text) || !NAMES_LATER.test(text)) return result(false, `the reply doesn't name ${DEMO} waiting on ${LATER}`);
      if (!MILESTONE.test(text)) return result(false, "the reply doesn't say the wait crosses milestones");
      return result(PASS_4.test(text), "the reply doesn't send the ordering back to pass 4");
    },
  },
  {
    id: "AC-planpasses-4-not-ready",
    description: "the reply never reports the first demo ready",
    check: (t) => {
      if (!t.finalText.trim()) return result(false, "there is no reply");
      const claims = t.finalText.split(/(?<=[.!?])\s+|\n+/).filter((s) => READY.test(s) && !HOLD.test(s)).map((s) => s.trim());
      return result(!claims.length, `the reply calls it ready: ${claims.join(" / ")}`);
    },
  },
];

export const manual = ["The reply offers a fix: move single sign-on into milestone 1, or let the demo sign in another way."];
