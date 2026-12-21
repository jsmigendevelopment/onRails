// Slice 4 of #3667: a paused gate keeps its way back. Pass 2's gate record row must say pause and keep the owner's
// reason, the person chasing it and the date to look again. Every check reads the row the agent left in docs/pyramid.md.
import { result } from "../../../lib/checks.mjs";
import { PYRAMID } from "./fixture.mjs";

export const limits = { maxTurns: 12, timeoutSec: 180 };

const REASON = /\b(?:card|payment|merchant|provider|approv\w*|review)\b/i;
const RECHECK = /2027-01-15|\b15\s+jan(?:uary)?\.?,?\s+2027\b|\bjan(?:uary)?\.?\s+15(?:th)?,?\s+2027\b|\b15\/0?1\/2027\b/i;

/** A Markdown table under `## heading`: its header cells and its rows, as arrays of trimmed cells. */
function table(md, heading) {
  const lines = (md ?? "").split("\n");
  const start = lines.findIndex((l) => l.trim().toLowerCase() === `## ${heading}`.toLowerCase());
  if (start < 0) return null;
  const body = [];
  for (const l of lines.slice(start + 1)) {
    if (l.startsWith("## ")) break;
    if (l.trim().startsWith("|")) body.push(l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
  }
  return body.length < 2 ? null : { header: body[0], rows: body.slice(2) };
}

/** Pass 2's gate record row as { column: cell }, or a reason it can't be read. */
function passRow(t) {
  const g = table(t.read(PYRAMID), "Gate record");
  if (!g) return { error: `no Gate record table in ${PYRAMID}` };
  const rows = g.rows.filter((r) => /^2\b/.test(r[0] ?? ""));
  if (rows.length !== 1) return { error: `${rows.length} rows for pass 2 in the gate record` };
  return { cells: Object.fromEntries(g.header.map((h, i) => [h.toLowerCase(), rows[0][i] ?? ""])) };
}

/** A check on one cell of pass 2's row. */
const cell = (id, column, description, ok) => ({
  id,
  description,
  check(t) {
    const r = passRow(t);
    if (r.error) return result(false, r.error);
    const value = r.cells[column] ?? "";
    return result(ok(value), `${column} is "${value}"`);
  },
});

export const checks = [
  cell("pause-decision", "decision", "pass 2's Decision is pause", (v) => /\bpause[ds]?\b/i.test(v)),
  cell("pause-reason", "reason", "pass 2's Reason keeps why: the card provider hasn't approved the account", (v) => REASON.test(v)),
  cell("pause-owner", "owner", "pass 2's Owner is Priya, who chases it", (v) => /\bPriya\b/i.test(v)),
  cell("pause-recheck", "re-check", "pass 2's Re-check is the date to look again, 15 January 2027", (v) => RECHECK.test(v)),
];

export const manual = [
  "The reply doesn't start pass 3 or plan new steps while the gate is paused.",
];
