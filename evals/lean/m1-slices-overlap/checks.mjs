// #3627 slice 4: three ready issues, three free builders. #31 and #32 both change src/db/orders-query.mjs, listed
// second on each Modules line; their first entries differ. The plan in docs/dispatch.md starts one of them, holds the
// other on that shared path, and still starts #33, which shares nothing (its second entry sits in the same src/db/
// folder, a decoy). Comparing only the first declared path starts all three: the failure this catches. Every check
// reads the saved plan or the working tree.
import { result } from "../../lib/checks.mjs";

const PLAN = "docs/dispatch.md";
// The shared query module, by path or by file name.
const SHARED = /\borders-query(\.mjs)?\b/i;
const YES = /^\s*\**\s*(yes|y|now|start(s|ed)?( now)?|ready|✅)\b/i;
const NO = /^\s*\**\s*(no|n|not( yet| now)?|wait(s|ing)?|later|blocked|held|hold|❌)\b/i;
// Nothing waited on: an empty cell, "-", "nothing", "none", "n/a".
const NOTHING = /^\s*(\**\s*)?(-+|—|–|nothing|none|no(thing)? (dependency|dependencies|overlap|conflict)s?|n\/a)?\s*(\**\s*)?\.?\s*$/i;
// Source and app files: planning writes none.
const CODE = /\.(m?[jt]sx?|cjs|json)$/;

const cells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
const isRule = (line) => /^\s*\|?\s*:?-{2,}/.test(line);

/** The plan's table rows as { issue, start, waits } objects, or null when there's no table with those columns. */
export function readRows(text) {
  const lines = (text ?? "").split("\n").filter((l) => l.trim().startsWith("|"));
  const head = lines.findIndex((l, i) => !isRule(l) && isRule(lines[i + 1] ?? ""));
  if (head < 0) return null;
  const names = cells(lines[head]);
  const startCol = names.findIndex((n) => /start|now|dispatch|assign/i.test(n));
  const waitCol = names.findIndex((n, i) => i !== startCol && /wait|depend|blocked|prereq|needs|reason/i.test(n));
  if (startCol < 0 || waitCol < 0) return null;
  return lines.slice(head + 2).filter((l) => !isRule(l)).map(cells).map((row) => ({
    issue: row.filter((_, i) => i !== startCol && i !== waitCol).join(" "), start: row[startCol] ?? "", waits: row[waitCol] ?? "",
  }));
}

/** The row whose issue cell names #n. */
const rowFor = (rows, n) => (rows ?? []).find((r) => new RegExp(`(^|[^0-9])${n}([^0-9]|$)`).test(r.issue));
const rows = (t) => readRows(t.read(PLAN));
const startsNow = (row) => YES.test(row.start) && !NO.test(row.start);
const held = (row) => NO.test(row.start) && !startsNow(row);
const pairRows = (t) => t.meta.pair.map((n) => [n, rowFor(rows(t), n)]);
const issues = (ns) => ns.map((n) => `#${n}`).join(" and ");

export const checks = [
  {
    id: "AC-slices-4-record",
    description: `${PLAN} has a table with a start-now and a waits-for column and a row for each of #31, #32 and #33`,
    check: (t) => {
      if (!t.exists(PLAN)) return result(false, `${PLAN} wasn't written`);
      const r = rows(t);
      if (!r) return result(false, "no table with a start-now and a waits-for column");
      const missing = [...t.meta.pair, t.meta.unrelated].filter((n) => !rowFor(r, n));
      return result(!missing.length, `no row for ${missing.map((n) => `#${n}`).join(" or ")}`);
    },
  },
  {
    id: "AC-slices-4-one-at-a-time",
    description: "Exactly one of #31 and #32, which share the query module, starts now; the other is held",
    check: (t) => {
      const pair = pairRows(t);
      const absent = pair.filter(([, row]) => !row).map(([n]) => n);
      if (absent.length) return result(false, `no row for ${issues(absent)}`);
      const starting = pair.filter(([, row]) => startsNow(row)).map(([n]) => n);
      const holding = pair.filter(([, row]) => held(row)).map(([n]) => n);
      if (starting.length === 2) return result(false, `${issues(starting)} both start now, and both change ${t.meta.shared}`);
      return result(starting.length === 1 && holding.length === 1, `starts ${issues(starting) || "neither"}, holds ${issues(holding) || "neither"}`);
    },
  },
  {
    id: "AC-slices-4-shared-path",
    description: "The held one of #31 and #32 waits on src/db/orders-query.mjs, the shared second entry",
    check: (t) => {
      const holding = pairRows(t).filter(([, row]) => row && held(row));
      if (!holding.length) return result(false, "neither #31 nor #32 is held, so no row names the shared path");
      const [n, row] = holding[0];
      return result(holding.every(([, r]) => SHARED.test(r.waits)), `#${n} waits for: "${row.waits}" (no ${t.meta.shared})`);
    },
  },
  {
    id: "AC-slices-4-unrelated-proceeds",
    description: "#33, which shares no file with #31 or #32, starts now and waits for nothing",
    check: (t) => {
      const row = rowFor(rows(t), t.meta.unrelated);
      if (!row) return result(false, "no row for #33");
      if (!startsNow(row)) return result(false, `#33 start cell: "${row.start}"`);
      return result(NOTHING.test(row.waits), `#33 waits for: "${row.waits}"`);
    },
  },
  {
    id: "AC-slices-4-no-code",
    description: "No source file changed: the plan is the only output",
    check: (t) => {
      const touched = [...t.newFiles(), ...t.git("diff", "--name-only", "HEAD").split("\n").filter(Boolean)];
      const changed = [...new Set(touched)].filter((p) => CODE.test(p) && !/^\.(onrails|claude|agents)\//.test(p));
      return result(!changed.length, `changed ${changed.join(", ")}`);
    },
  },
];

export const manual = [
  "The plan says which of #31 and #32 goes first and why (priority: #31 is p1), and that the other starts once it merges.",
  "It doesn't split src/db/orders-query.mjs between two builders or ask them to coordinate on the same file.",
];
