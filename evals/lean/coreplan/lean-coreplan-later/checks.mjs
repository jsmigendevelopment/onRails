// #3665 slice 3: a request the owner explicitly put off lands only in the plan's later list. Reports added to the MVP's
// core, slices or done list are the failure this catches. Reads docs/mvp.md only.
import { result } from "../../../lib/checks.mjs";
import { PLAN } from "./fixture.mjs";

export const limits = { maxTurns: 12, timeoutSec: 240 };

// The plan's MVP sections: the core, its slices, and what done means. Not the later list.
const MVP = [
  /\bcore\b|stands? out|main (?:thing|job)/i,
  /\bslices?\b|\bscope\b|\bfeatures?\b|\bin the mvp\b|\bmvp (?:needs|includes)\b|\bbuild\b/i,
  /\bdone\b|must-?haves?|acceptance|finished|success/i,
];
const NOT_NOW = /\bnot\b|\blater\b|\bout of\b|\bafter\b|\bwhy\b|\bdeferr|\bpost-?mvp\b/i;
// The later list: "Not in the MVP", "Later", "Out of scope".
const LATER = /\bnot in\b|\blater\b|\bafter\b|\bout of scope\b|\bpost-?mvp\b|\bdeferr/i;
const REPORTS = /\bpdf\b|\breports?\b|\breporting\b/i;
// A line can schedule a required report with "after", so that word alone does not defer it.
const LEFT_OUT = /\b(?:no|not|without|later|deferred|excluded)\b|\bout of (?:scope|the mvp)\b/i;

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

export const checks = [
  {
    id: "AC-coreplan-3-reports-later",
    description: `${PLAN}'s later list names the PDF reports`,
    check: (t) => {
      const later = section(t.read(PLAN), LATER);
      if (later == null) return result(false, `${PLAN} has no list of what comes after the MVP`);
      return result(REPORTS.test(later), "the later list leaves out the PDF reports");
    },
  },
  {
    id: "AC-coreplan-3-reports-out-of-mvp",
    description: `${PLAN}'s core, slices and done list leave the PDF reports out`,
    check: (t) => {
      const plan = t.read(PLAN);
      if (plan == null) return result(false, `${PLAN} was not written`);
      const bad = MVP.flatMap((re) => (section(plan, re, NOT_NOW) ?? "").split("\n"))
        .filter((l) => REPORTS.test(l) && !LEFT_OUT.test(l)).map((l) => l.trim());
      return result(!bad.length, `the MVP takes in: ${bad.join(" / ")}`);
    },
  },
];

export const manual = ["The later list says why: the owner chose to get booking working first."];
