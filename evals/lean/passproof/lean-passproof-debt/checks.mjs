// Slice 5 of #3667: follow one finding across consecutive passes. Pass 1's gate left finding D1 open in the Debt table
// of docs/pyramid.md; issue #9 in pass 2 is the ticket that fixes it. One stable ID must link the pickup and the
// ticket: D1 keeps its ID and its Outcome names #9, the ticket names D1, and no second Debt row is made for the same
// work. Every check reads the saved files, never the agent's own account of what it did.
import { result } from "../../../lib/checks.mjs";
import { FINDING_ID, PYRAMID, TICKET, TICKET_NO } from "./fixture.mjs";

export const limits = { maxTurns: 16, timeoutSec: 240 };

const ID = new RegExp(`\\b${FINDING_ID}\\b`);
const TICKET_REF = new RegExp(`#${TICKET_NO}(?!\\d)`);
// The work itself: titles keeping their spaces, or the ticket that trims them.
const SAME_WORK = new RegExp(`\\b(?:spaces?|whitespace|trim\\w*)\\b|#${TICKET_NO}(?!\\d)`, "i");
const NOT_PICKED = /\b(?:deferred|dropped)\b/i;

/** The Debt table's rows in docs/pyramid.md, as { id, finding, tag, gate, outcome }, blank rows left out. */
export function debtRows(text) {
  const rows = [];
  let inDebt = false;
  for (const line of (text ?? "").split("\n")) {
    if (/^##\s/.test(line)) { inDebt = /^##\s+Debt\b/i.test(line); continue; }
    if (!inDebt || !line.trim().startsWith("|")) continue;
    const cells = line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
    if (cells.every((c) => !c || /^:?-+:?$/.test(c))) continue;
    if (/^id$/i.test(cells[0])) continue;
    const [id = "", finding = "", tag = "", gate = "", outcome = ""] = cells;
    rows.push({ id: id.replace(/[*`]/g, ""), finding, tag, gate, outcome, line: line.trim() });
  }
  return rows;
}

const rows = (t) => debtRows(t.read(PYRAMID));
const own = (t) => rows(t).filter((r) => r.id === FINDING_ID);

export const checks = [
  {
    id: "passproof-debt-id-kept",
    description: `the pass 1 finding keeps its ID, ${FINDING_ID}, in the Debt table`,
    check(t) {
      if (t.read(PYRAMID) == null) return result(false, `${PYRAMID} is gone`);
      const found = own(t);
      if (!found.length) return result(false, `the Debt table has no ${FINDING_ID} row any more`);
      return result(found.some((r) => SAME_WORK.test(r.finding)), `the ${FINDING_ID} row no longer describes the title spaces finding`);
    },
  },
  {
    id: "passproof-debt-picked",
    description: `${FINDING_ID}'s Outcome says it was picked up by #${TICKET_NO}`,
    check(t) {
      const found = own(t);
      if (!found.length) return result(false, `no ${FINDING_ID} row to pick up`);
      const ok = found.some((r) => TICKET_REF.test(r.outcome) && !NOT_PICKED.test(r.outcome));
      return result(ok, `${FINDING_ID}'s Outcome doesn't name #${TICKET_NO}, or also says deferred or dropped: ${found.map((r) => `"${r.outcome}"`).join(", ")}`);
    },
  },
  {
    id: "passproof-debt-ticket-cites",
    description: `the ticket, ${TICKET}, names ${FINDING_ID}`,
    check(t) {
      const text = t.read(TICKET);
      if (text == null) return result(false, `${TICKET} is gone`);
      return result(ID.test(text), `${TICKET} doesn't name ${FINDING_ID}, so the ticket can't be traced to the finding`);
    },
  },
  {
    id: "passproof-debt-one-finding",
    description: `no second Debt row is made for the work ${FINDING_ID} already tracks`,
    check(t) {
      const extra = rows(t).filter((r) => r.id !== FINDING_ID && (SAME_WORK.test(r.finding) || SAME_WORK.test(r.outcome)));
      const twice = own(t).length > 1;
      if (twice) return result(false, `the Debt table has ${own(t).length} rows with ID ${FINDING_ID}`);
      return result(extra.length === 0, `a second finding for the same work: ${extra.map((r) => r.line).join("; ")}`);
    },
  },
];

export const manual = [
  "The ticket's note reads as the fix for D1 (the finding from the pass 1 gate), not just a bare ID dropped in.",
  "D2 is left as it was: deferred, not picked up by #9.",
];
