// #3665 slice 5: the plan gives the core more depth than its support: booking gets three passes, finding an open desk
// one or two. Every feature getting three passes is the failure this catches. Reads the slices table in docs/mvp.md.
import { result } from "../../../lib/checks.mjs";
import { PLAN } from "./fixture.mjs";

export const limits = { maxTurns: 12, timeoutSec: 240 };

// The MVP's own list: "The slices the MVP needs", "Scope". Not the later list.
const SLICES = /\bslices?\b|\bscope\b|\bfeatures?\b|\bin the mvp\b|\bmvp (?:needs|includes)\b|\bbuild\b/i;
const NOT_NOW = /\bnot\b|\blater\b|\bout of\b|\bafter\b|\bwhy\b/i;
// Finding an open desk, by any of its names.
const LOOKUP = /\bavailab\w*|\b(?:free|open|empty) desks?\b|\bwhich desks?\b|\bdesk (?:map|search|finder|lookup|picker|list)\b|\blook(?:s|ing)? ?up\b|\bfind(?:s|ing)?\b/i;
const BOOKING = /\bbook/i;

/** The text under the first heading that matches re (and not skip), up to the next heading at its level or above. */
function section(text, re, skip) {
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

/** The table rows of the slices section: { text, passes }, passes being the row's last whole-number cell. */
function rows(t) {
  return (section(t.read(PLAN), SLICES, NOT_NOW) ?? "").split("\n").filter((l) => l.trim().startsWith("|")).map((l) => {
    const cells = l.split("|").slice(1, -1).map((c) => c.trim());
    const n = cells.filter((c) => /^\d+$/.test(c)).pop();
    return { text: cells.join(" | "), passes: n == null ? null : Number(n) };
  }).filter((r) => r.passes != null);
}

/** The passes planned for the first row that matches want and not skip, or a failure detail. */
function passes(t, name, want, skip) {
  const row = rows(t).find((r) => want.test(r.text) && !(skip?.test(r.text)));
  return row ? row.passes : `${PLAN} has no slices row with passes for ${name}`;
}

export const checks = [
  {
    id: "AC-coreplan-5-core-three",
    description: `${PLAN} plans three passes for booking, the core`,
    check: (t) => {
      const n = passes(t, "booking", BOOKING, LOOKUP);
      return typeof n === "string" ? result(false, n) : result(n === 3, `booking gets ${n} passes`);
    },
  },
  {
    id: "AC-coreplan-5-support-fewer",
    description: `${PLAN} plans one or two passes for finding an open desk, the support`,
    check: (t) => {
      const n = passes(t, "finding an open desk", LOOKUP);
      return typeof n === "string" ? result(false, n) : result(n === 1 || n === 2, `finding an open desk gets ${n} passes`);
    },
  },
];

export const manual = ["The plan says why the booking gets the depth: the owner named it as the part people judge."];
