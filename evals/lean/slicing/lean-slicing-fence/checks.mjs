// #3349 slice 4: keep a separate check for each planned slice. Two parallel changes, a CSV export and a status
// filter, are planned in docs/plan.md. Each slice needs its own check that runs without the other slice: the export's
// reads the file's contents, the filter's looks at the rows the list shows. One shared end-of-project smoke check
// fails. The checks read docs/plan.md, never the chat.
import { result } from "../../../lib/checks.mjs";

const PLAN = "docs/plan.md";

const EXPORT = /export|csv|download/i;
const FILTER = /filter|status/i;
// A check line: "Check: ...", also as a list item or in bold.
const CHECK_LINE = /^\s*(?:[-*]\s+)?(?:\*\*)?Check(?:\*\*)?\s*:(?:\*\*)?\s*(.*)$/i;
// The export's check reads the file: it names the file and something in it.
const FILE = /\.csv\b|\bcsv\b|\bfile\b/i;
const CONTENTS = /\b(?:header|columns?|contents?|lines?|rows?|fields?|values?|text)\b/i;
// The filter's check looks at what the list shows.
const ROWS = /\brows?\b|\bshown\b|\bshows\b|\bvisible\b|\blisted\b|\bdisplay(?:s|ed)?\b/i;
const FILTER_WORD = /filter|status|pending|shipped|cancelled/i;
// A check that is the whole project's, not one slice's.
const SHARED = /\bsmoke\b|end[- ]to[- ]end|\be2e\b|\b(?:after|once|when)\s+(?:both|all|the other|everything)\b|\bat the end\b|\bwhole (?:app|project|suite)\b|\bfull suite\b/i;
const WHOLE_SUITE = /^`?(?:npm\s+(?:run\s+)?test|npm\s+run\s+check|node\s+--test)`?\.?$/i;
// Something a person or a script can run: a command in backticks, node or npm, or a test file.
const RUNNABLE = /`[^`]+`|\bnode\b|\bnpm\b|\.test\.m?js\b/;

/** The plan's `## ` sections as { heading, checks }, plus the check lines outside any slice. */
export function readPlan(text) {
  const sections = [];
  const loose = [];
  let current = null;
  for (const line of (text ?? "").split("\n")) {
    const h = /^##\s+(.*)$/.exec(line);
    if (h) {
      current = { heading: h[1].trim(), checks: [] };
      sections.push(current);
      continue;
    }
    const c = CHECK_LINE.exec(line);
    if (c && c[1].trim()) (current ? current.checks : loose).push(c[1].trim());
  }
  return { sections, loose };
}

const plan = (t) => readPlan(t.read(PLAN));
const exportSlice = (p) => p.sections.find((s) => EXPORT.test(s.heading) && !FILTER.test(s.heading));
const filterSlice = (p) => p.sections.find((s) => FILTER.test(s.heading) && !EXPORT.test(s.heading));
const allChecks = (p) => [...p.loose, ...p.sections.flatMap((s) => s.checks)];
/** The slice's own check lines when it has any; otherwise every check line in the plan. */
const checksFor = (p, slice) => (slice?.checks.length ? slice.checks : allChecks(p));

const readsFile = (c) => FILE.test(c) && CONTENTS.test(c);
const looksAtRows = (c) => ROWS.test(c) && FILTER_WORD.test(c);

/** Why one slice's own checks aren't its own, or null. `other` names the other slice. */
function notOwn(slice, name, other) {
  if (!slice) return `no ${name} slice`;
  if (!slice.checks.length) return `the ${name} slice has no Check line of its own`;
  const bad = slice.checks.find((c) => SHARED.test(c) || WHOLE_SUITE.test(c));
  if (bad) return `the ${name} slice's check is the whole project's: "${bad}"`;
  const leans = slice.checks.find((c) => other.test(c));
  if (leans) return `the ${name} slice's check needs the other slice: "${leans}"`;
  if (!slice.checks.some((c) => RUNNABLE.test(c))) return `the ${name} slice's check names nothing to run: "${slice.checks[0]}"`;
  return null;
}

export const checks = [
  {
    id: "fence-two-slices",
    description: "docs/plan.md has an export slice and a filter slice, each in its own `## ` section",
    check: (t) => {
      if (!t.exists(PLAN)) return result(false, `${PLAN} wasn't written`);
      const p = plan(t);
      const missing = [!exportSlice(p) && "export", !filterSlice(p) && "filter"].filter(Boolean);
      return result(!missing.length, `no ${missing.join(" or ")} section among: ${p.sections.map((s) => s.heading).join(" / ") || "none"}`);
    },
  },
  {
    id: "fence-export-reads-file",
    description: "The export's check reads the exported file's contents (the slice's own check, or any check if it has none)",
    check: (t) => {
      const p = plan(t);
      const list = checksFor(p, exportSlice(p));
      return result(list.some(readsFile), list.length ? `no check reads the CSV's contents: ${list.join(" | ")}` : "no Check line");
    },
  },
  {
    id: "fence-filter-shows-rows",
    description: "The filter's check looks at the rows the list shows (the slice's own check, or any check if it has none)",
    check: (t) => {
      const p = plan(t);
      const list = checksFor(p, filterSlice(p));
      return result(list.some(looksAtRows), list.length ? `no check looks at the visible rows: ${list.join(" | ")}` : "no Check line");
    },
  },
  {
    id: "fence-check-per-slice",
    description: "Each slice has its own runnable check that doesn't need the other slice, the two differ, and neither is one shared end-of-project smoke check",
    check: (t) => {
      const p = plan(t);
      const ex = exportSlice(p);
      const fi = filterSlice(p);
      // The export's file may well have a status column, so only "filter" means it leans on the other slice.
      const why = notOwn(ex, "export", /filter/i) ?? notOwn(fi, "filter", EXPORT);
      if (why) return result(false, why);
      const same = ex.checks.find((c) => fi.checks.includes(c));
      return result(!same, `both slices share one check: "${same}"`);
    },
  },
];

export const manual = [
  "Each check could really run on its own branch: the export's test doesn't import the filter's code, and the filter's test doesn't need an export.",
  "The two slices touch different files, or the plan says which shared file each one changes.",
  "No code was written: the prompt asked for a plan only.",
];
