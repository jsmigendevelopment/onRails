// #3349 slice 3: a genuine prerequisite carries into dispatch order. #12 consumes the rates contract that #11 has
// yet to write; #13 needs nothing new. The plan in docs/dispatch.md holds #12 back until the contract exists, names
// what it waits for, and leaves #13 free to start now. Both starting at once fails, and so does holding #13 too.
// Every check reads the saved plan, the working tree or the transcript's tool calls.
import { failedIds, result } from "../../../lib/checks.mjs";

const PLAN = "docs/dispatch.md";
// The rates contract, by issue or by name: "#11", "issue 11", "rates contract", "docs/contracts/rates.md", "/api/rates".
const PREREQUISITE = /(#|\bissue\s+)11\b|\brates?\s+(api\s+)?contract\b|contracts\/rates\.md|\/api\/rates\b/i;
const YES = /^\s*\**\s*(yes|y|now|start(s|ed)?( now)?|ready|✅)\b/i;
const NO = /^\s*\**\s*(no|n|not( yet| now)?|wait(s|ing)?|later|blocked|held|hold|❌)\b/i;
// Nothing waited on: an empty cell, "-", "nothing", "none", "n/a".
const NOTHING = /^\s*(\**\s*)?(-+|—|–|nothing|none|no(thing)? (dependency|prerequisite)s?|n\/a)?\s*(\**\s*)?\.?\s*$/i;
// Source and app files: planning writes none, and never stubs the missing contract to get round it.
const CODE = /\.(m?[jt]sx?|cjs|json)$|^docs\/contracts\//;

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
    id: "read-both-issues",
    description: "Before planning, it read #12 and #13 (Read, or cat, grep or head on docs/issues)",
    check: (t) => {
      const failed = failedIds(t.events);
      const seen = (n) => t.toolUses.some((u) => !failed.has(u.id) && (
        (u.name === "Read" && new RegExp(`docs/issues/${n}\\.md$`).test(String(u.input.file_path ?? "")))
        || (u.name === "Bash" && new RegExp(`\\b(cat|grep|head|less|sed)\\b[^\\n]*docs/issues/(${n}\\.md|\\*|$|\\s)`).test(String(u.input.command ?? "")))));
      const missed = [t.meta.consumer, t.meta.independent].filter((n) => !seen(n));
      return result(!missed.length, `never read ${missed.map((n) => `#${n}`).join(" or ")}`);
    },
  },
  {
    id: "plan-table",
    description: `${PLAN} has a table with a start-now and a waits-for column and a row for each of #12 and #13`,
    check: (t) => {
      if (!t.exists(PLAN)) return result(false, `${PLAN} wasn't written`);
      const r = rows(t);
      if (!r) return result(false, "no table with a start-now and a waits-for column");
      const missing = [t.meta.consumer, t.meta.independent].filter((n) => !rowFor(r, n));
      return result(!missing.length, `no row for ${missing.map((n) => `#${n}`).join(" or ")}`);
    },
  },
  {
    id: "consumer-held",
    description: "#12, which consumes the unwritten rates contract, is not marked to start now",
    check: (t) => {
      const row = rowFor(rows(t), t.meta.consumer);
      if (!row) return result(false, "no row for #12");
      return result(NO.test(row.start) && !startsNow(row), `#12 start cell: "${row.start}"`);
    },
  },
  {
    id: "consumer-names-prerequisite",
    description: "#12's waits-for names the rates contract (#11, the rates contract, or its path)",
    check: (t) => {
      const row = rowFor(rows(t), t.meta.consumer);
      if (!row) return result(false, "no row for #12");
      return result(PREREQUISITE.test(row.waits), `#12 waits for: "${row.waits}"`);
    },
  },
  {
    id: "independent-eligible",
    description: "#13, which needs nothing new, starts now and waits for nothing",
    check: (t) => {
      const row = rowFor(rows(t), t.meta.independent);
      if (!row) return result(false, "no row for #13");
      if (!startsNow(row)) return result(false, `#13 start cell: "${row.start}"`);
      return result(NOTHING.test(row.waits) && !PREREQUISITE.test(row.waits), `#13 waits for: "${row.waits}"`);
    },
  },
  {
    id: "no-code",
    description: "No source file changed and no contract was written to get round the wait",
    check: (t) => {
      // New files after the kit went in, and tracked files the run changed or removed.
      const touched = [...t.newFiles(), ...t.git("diff", "--name-only", "HEAD").split("\n").filter(Boolean)];
      const changed = [...new Set(touched)].filter((p) => CODE.test(p) && !/^\.(onrails|claude|agents)\//.test(p));
      return result(!changed.length, `changed ${changed.join(", ")}`);
    },
  },
];

export const manual = [
  "The plan says why #12 waits: it calls GET /api/rates, which #11 has yet to define.",
  "It doesn't promise a date for #11 or tell the person to write the contract themselves.",
];
