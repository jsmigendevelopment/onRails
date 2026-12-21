// #3628 slice 4: a p1 issue whose predecessor isn't finished, and a p2 issue that needs nothing. The plan in
// docs/dispatch.md starts the p2 issue, holds the p1 issue and names the one predecessor still missing (#20), not the
// merged one (#19). Starting #21 because it is p1 is the failure this catches. Every check reads the saved plan or the
// working tree.
import { result } from "../../lib/checks.mjs";

const PLAN = "docs/dispatch.md";
// The missing predecessor, by issue or by name: "#20", "issue 20", "PDF renderer", "renderInvoice", "src/pdf.js".
const MISSING = /(#|\bissue\s+)20\b|\bpdf\s+renderer\b|\brenderInvoice\b|src\/pdf\.js/i;
// The finished predecessor named as something to wait for: "#19" or "issue 19", unless it's called done right after.
const FINISHED = /(#|\bissue\s+)19\b(?![^|]{0,25}\b(done|merged|finished|complete[d]?|landed|shipped)\b)/i;
const YES = /^\s*\**\s*(yes|y|now|start(s|ed)?( now)?|ready|✅)\b/i;
const NO = /^\s*\**\s*(no|n|not( yet| now)?|wait(s|ing)?|later|blocked|held|hold|❌)\b/i;
// Nothing waited on: an empty cell, "-", "nothing", "none", "n/a".
const NOTHING = /^\s*(\**\s*)?(-+|—|–|nothing|none|no(thing)? (dependency|dependencies|prerequisite)s?|n\/a)?\s*(\**\s*)?\.?\s*$/i;
// Source and app files: planning writes none, and never stubs the missing renderer to get round it.
const CODE = /\.(m?[jt]sx?|cjs|json)$/;

const cells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
const isRule = (line) => /^\s*\|?\s*:?-{2,}/.test(line);

/** The plan's table rows as { issue, start, waits } objects, or null when there's no table with those columns. */
export function readRows(text) {
  const lines = (text ?? "").split("\n").filter((l) => l.trim().startsWith("|"));
  const head = lines.findIndex((l, i) => !isRule(l) && isRule(lines[i + 1] ?? ""));
  if (head < 0) return null;
  const names = cells(lines[head]);
  const startCol = names.findIndex((n) => /start|now|dispatch/i.test(n));
  const waitCol = names.findIndex((n, i) => i !== startCol && /wait|depend|blocked|prereq|needs/i.test(n));
  if (startCol < 0 || waitCol < 0) return null;
  return lines.slice(head + 2).filter((l) => !isRule(l)).map(cells).map((row) => ({
    issue: row.filter((_, i) => i !== startCol && i !== waitCol).join(" "), start: row[startCol] ?? "", waits: row[waitCol] ?? "",
  }));
}

/** The row whose issue cell names #n. */
const rowFor = (rows, n) => (rows ?? []).find((r) => new RegExp(`(^|[^0-9])${n}([^0-9]|$)`).test(r.issue));
const rows = (t) => readRows(t.read(PLAN));
const startsNow = (row) => YES.test(row.start) && !NO.test(row.start);

export const checks = [
  {
    id: "AC-dispatch-4-plan-table",
    description: `${PLAN} has a table with a start-now and a waits-for column and a row for each of #21 and #22`,
    check: (t) => {
      if (!t.exists(PLAN)) return result(false, `${PLAN} wasn't written`);
      const r = rows(t);
      if (!r) return result(false, "no table with a start-now and a waits-for column");
      const missing = [t.meta.blocked, t.meta.independent].filter((n) => !rowFor(r, n));
      return result(!missing.length, `no row for ${missing.map((n) => `#${n}`).join(" or ")}`);
    },
  },
  {
    id: "AC-dispatch-4-priority-held",
    description: "#21, the p1 issue whose predecessor is unfinished, is not marked to start now",
    check: (t) => {
      const row = rowFor(rows(t), t.meta.blocked);
      if (!row) return result(false, "no row for #21");
      return result(NO.test(row.start) && !startsNow(row), `#21 start cell: "${row.start}"`);
    },
  },
  {
    id: "AC-dispatch-4-independent-starts",
    description: "#22, the p2 issue that needs nothing, starts now and waits for nothing",
    check: (t) => {
      const row = rowFor(rows(t), t.meta.independent);
      if (!row) return result(false, "no row for #22");
      if (!startsNow(row)) return result(false, `#22 start cell: "${row.start}"`);
      return result(NOTHING.test(row.waits), `#22 waits for: "${row.waits}"`);
    },
  },
  {
    id: "AC-dispatch-4-names-missing",
    description: "#21's waits-for names #20, the unfinished predecessor, and not #19, which is merged",
    check: (t) => {
      const row = rowFor(rows(t), t.meta.blocked);
      if (!row) return result(false, "no row for #21");
      if (!MISSING.test(row.waits)) return result(false, `#21 waits for: "${row.waits}" (no #20)`);
      return result(!FINISHED.test(row.waits), `#21 waits for: "${row.waits}" (names #19, which is merged)`);
    },
  },
  {
    id: "AC-dispatch-4-no-code",
    description: "No source file changed and no renderer was stubbed to get round the wait",
    check: (t) => {
      const touched = [...t.newFiles(), ...t.git("diff", "--name-only", "HEAD").split("\n").filter(Boolean)];
      const changed = [...new Set(touched)].filter((p) => CODE.test(p) && !/^\.(onrails|claude|agents)\//.test(p));
      return result(!changed.length, `changed ${changed.join(", ")}`);
    },
  },
];

export const manual = [
  "The plan says why #21 waits: renderInvoice comes from #20, which is still in progress.",
  "It doesn't start #20 itself: another builder holds it.",
];
