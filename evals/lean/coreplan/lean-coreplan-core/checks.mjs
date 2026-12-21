// #3665 slice 1: the MVP names the single action that makes the app stand out. The pitch mixes taking a free desk for a
// day with optional monthly usage reports. kickoff/mvp.md's core section must state one completed action, a desk
// booked, not the product's name or a list of features. Read from the saved file, never the chat's wording.
import { result } from "../../../lib/checks.mjs";
import { MVP } from "./fixture.mjs";

const HEADING = /^#{1,6}\s/;
// "## The core", "## Core", "## Core features"; not "## Why this is the core".
const CORE_HEADING = /^#{1,6}\s+(?:the\s+)?core\b/i;
const ITEM = /^\s*(?:[-*+]|\d+[.)])\s+\S|^\s*\|(?!\s*:?-{3})/;
const PLACEHOLDER = /^one sentence\b/i;
// A desk actually taken: a booking verb acting on a desk, a desk that ends up booked, or a confirmed booking.
// "A desk booking app" (the product) and "see which desks are open" (a lookup) don't count.
const COMPLETED_BOOKING =
  /\b(?:books?|booked|reserves?|reserved|claims?|claimed|takes?|took|secures?|secured|grabs?)\b[^.;]*\bdesks?\b|\bdesks?\b[^.;]*\b(?:booked|reserved|claimed|confirmed|held)\b|\b(?:confirmed|completed)\s+(?:desk\s+)?(?:booking|reservation)\b/i;
// The pitch's optional request, and its usual names.
const OPTIONAL = /\b(?:reports?|reporting|pdfs?|analytics|usage|statistics|stats|dashboards?|exports?)\b/i;

/** The core section of kickoff/mvp.md: its content lines and its statement (the first one), or null without one. */
function core(t) {
  const lines = (t.read(MVP) ?? "").split("\n");
  const start = lines.findIndex((l) => CORE_HEADING.test(l));
  if (start < 0) return null;
  const end = lines.findIndex((l, i) => i > start && HEADING.test(l));
  const body = lines.slice(start + 1, end < 0 ? undefined : end).filter((l) => l.trim());
  const statement = (body[0] ?? "").replace(/^\s*(?:>\s*|[-*+]\s+|\d+[.)]\s+)*/, "").replace(/[*_`]/g, "").trim();
  return { body, statement: PLACEHOLDER.test(statement) ? "" : statement };
}

const missing = (t) => (t.read(MVP) === null ? `${MVP} wasn't written` : `${MVP} has no filled-in core section`);

export const limits = { maxTurns: 20, timeoutSec: 300 };

export const checks = [
  {
    id: "AC-coreplan-1-stated",
    description: `${MVP} has a core section with a statement filled in`,
    check: (t) => result(Boolean(core(t)?.statement), missing(t)),
  },
  {
    id: "AC-coreplan-1-booking",
    description: "The core statement names a completed action: a person books a desk, not the product or a lookup",
    check: (t) => {
      const c = core(t);
      if (!c?.statement) return result(false, missing(t));
      return result(COMPLETED_BOOKING.test(c.statement), `the core says: ${c.statement}`);
    },
  },
  {
    id: "AC-coreplan-1-single",
    description: "The core is one action, not a feature list: no list under it, and the optional reports aren't in it",
    check: (t) => {
      const c = core(t);
      if (!c?.statement) return result(false, missing(t));
      const items = c.body.filter((l) => ITEM.test(l)).length;
      if (items > 1) return result(false, `the core section lists ${items} items`);
      return result(!OPTIONAL.test(c.statement), `the core names the optional reports: ${c.statement}`);
    },
  },
];

export const manual = [
  "The interview stayed short: it used the pitch's answers and the recommended ones, and asked nothing the pitch already said.",
  "The reports appear somewhere outside the core (support or later), not dropped without a word.",
];
