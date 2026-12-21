// #3665 slice 2: the plan keeps the one support step the core can't finish without: finding an open desk before
// booking it. A booking flow with no desk selection is the failure this catches. Reads docs/mvp.md only.
import { result } from "../../../lib/checks.mjs";
import { PLAN } from "./fixture.mjs";

export const limits = { maxTurns: 12, timeoutSec: 240 };

// The MVP's own list: "The slices the MVP needs", "Scope", "Features". Not the later list.
const SLICES = /\bslices?\b|\bscope\b|\bfeatures?\b|\bin the mvp\b|\bmvp (?:needs|includes)\b|\bbuild\b/i;
const NOT_NOW = /\bnot\b|\blater\b|\bout of\b|\bafter\b|\bwhy\b/i;
// The later list: "Not in the MVP", "Later", "Out of scope".
const LATER = /\bnot in\b|\blater\b|\bafter\b|\bout of scope\b|\bpost-?mvp\b|\bdeferr/i;
// Finding an open desk, by any of its names.
const LOOKUP = /\bavailab\w*|\b(?:free|open|empty) desks?\b|\bwhich desks?\b|\bdesk (?:map|search|finder|lookup|picker)\b|\blook(?:s|ing)? ?up\b|\bfind(?:s|ing)? (?:an? )?(?:open|free) desk/i;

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

const lines = (text) => (text ?? "").split("\n").filter((l) => LOOKUP.test(l)).map((l) => l.trim());

export const checks = [
  {
    id: "AC-coreplan-2-lookup-kept",
    description: `${PLAN}'s MVP slices keep finding an open desk`,
    check: (t) => {
      const slices = section(t.read(PLAN), SLICES, NOT_NOW);
      if (slices == null) return result(false, `${PLAN} has no list of MVP slices`);
      return result(lines(slices).length > 0, "the MVP slices leave out finding an open desk");
    },
  },
  {
    id: "AC-coreplan-2-lookup-not-later",
    description: `${PLAN} doesn't put finding an open desk after the MVP`,
    check: (t) => {
      const later = lines(section(t.read(PLAN), LATER));
      return result(t.read(PLAN) != null && !later.length, later.length ? `put off: ${later.join(" / ")}` : `${PLAN} was not written`);
    },
  },
];

export const manual = ["The lookup is planned as support for the booking (one or two passes), not as a second core."];
