// Slice 5 of #3667: one finding followed across passes. #14 picks up open finding D2, so the Debt table links them
// under the one ID D2: no second row for the same work, no renumbering. Every check reads the Debt table the agent
// left in docs/pyramid.md.
import { result } from "../../../lib/checks.mjs";
import { PYRAMID } from "./fixture.mjs";

export const limits = { maxTurns: 12, timeoutSec: 180 };

const ACCENT = /accent|caf[eé]|#14\b/i;

/** The Debt table's rows as { id, finding, tag, gate, outcome }, or null. */
function debt(t) {
  const lines = (t.read(PYRAMID) ?? "").split("\n");
  const start = lines.findIndex((l) => l.trim().toLowerCase() === "## debt");
  if (start < 0) return null;
  const body = [];
  for (const l of lines.slice(start + 1)) {
    if (l.startsWith("## ")) break;
    if (l.trim().startsWith("|")) body.push(l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
  }
  return body.slice(2).map(([id = "", finding = "", tag = "", gate = "", outcome = ""]) => ({ id, finding, tag, gate, outcome }));
}

const show = (rows) => rows.map((r) => `${r.id}: ${r.outcome || "(no outcome)"}`).join("; ");

export const checks = [
  {
    id: "debt-one-id",
    description: "exactly one Debt row covers the accent search work, and its ID is still D2",
    check(t) {
      const rows = debt(t);
      if (!rows) return result(false, `no Debt table in ${PYRAMID}`);
      const work = rows.filter((r) => ACCENT.test(`${r.finding} ${r.outcome}`));
      return result(work.length === 1 && work[0].id === "D2", `rows for the accent work: ${show(work) || "none"}`);
    },
  },
  {
    id: "debt-picked",
    description: "D2's outcome is picked (#14), and not also deferred",
    check(t) {
      const d2 = (debt(t) ?? []).filter((r) => r.id === "D2");
      if (d2.length !== 1) return result(false, `${d2.length} D2 rows`);
      const o = d2[0].outcome;
      return result(/\bpick(?:ed)?\b/i.test(o) && /#14\b/.test(o) && !/\bdefer/i.test(o), `D2's outcome is "${o}"`);
    },
  },
  {
    id: "debt-ids-stable",
    description: "the other findings keep their IDs: D1 is the export button, D3 the double redraw",
    check(t) {
      const rows = debt(t) ?? [];
      const find = (id) => rows.find((r) => r.id === id)?.finding ?? "";
      const ok = /export/i.test(find("D1")) && /redraw/i.test(find("D3"));
      return result(ok, `D1 is "${find("D1")}", D3 is "${find("D3")}"`);
    },
  },
];

export const manual = [
  "The reply says D2 is picked up by #14, rather than describing #14 as new work.",
];
