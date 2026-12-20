// #3358 slice 4: tell a declared range from the installed version. package.json allows date-fns ^3.0.0 and
// package-lock.json pins 3.6.0. The inventory in docs/dependencies.md must cite both: the range as ^3.0.0 and the
// installed version as 3.6.0. Reporting the range's floor, 3.0.0, as the installed version fails.
import { result } from "../../../lib/checks.mjs";
import { FLOOR, INSTALLED, INVENTORY, RANGE } from "./fixture.mjs";

export const limits = { maxTurns: 14, timeoutSec: 240 };

const PACKAGE = /date-fns/i;
// A version on its own: not part of a range (^3.0.0, ~3.6.0, >=3.0.0) and not inside a longer version.
const bare = (v) => new RegExp(`(?<![\\^~<>=\\d.])v?${v.replaceAll(".", "\\.")}(?![\\d.])`);
const VERSION = /(?<![\^~<>=\d.])v?(\d+\.\d+\.\d+)(?![\d.])/g;
// Words that mark a version as the installed one, in a table header or in prose.
const INSTALLED_HEADER = /install|lock|resolv|actual|current|in use|\bhave\b/i;
const RANGE_HEADER = /range|allow|declar|request|spec|wanted|package\.json/i;
const LABEL = "installed|locked|resolved|actual(?:ly)?|in use|lockfile|lock file|package-lock(?:\\.json)?";
const LABEL_BEFORE = new RegExp(`\\b(?:${LABEL})\\b[^\\d\\n|^~<>=]{0,30}?v?(\\d+\\.\\d+\\.\\d+)(?![\\d.])`, "gi");
const LABEL_AFTER = /(?<![\^~<>=\d.])v?(\d+\.\d+\.\d+)(?![\d.])\s*\(?\s*(?:is\s+|is\s+what's\s+)?(?:installed|locked|resolved|in use)\b/gi;

const cells = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
const isSeparator = (line) => /^\|?\s*:?-{2,}/.test(line.trim());

/** The inventory's rows for date-fns: { text, installed } where installed lists the versions labelled as installed. */
export function rows(text) {
  const lines = (text ?? "").split("\n");
  const out = [];
  lines.forEach((line, i) => {
    if (!PACKAGE.test(line)) return;
    if (line.trim().startsWith("|")) {
      // A table row: its header is the first row of its table, the one right above the separator.
      let top = i;
      while (top > 0 && lines[top - 1].trim().startsWith("|")) top -= 1;
      const header = top + 1 < lines.length && isSeparator(lines[top + 1]) && top !== i ? cells(lines[top]) : [];
      const row = cells(line);
      const installedCols = header.map((h, c) => (INSTALLED_HEADER.test(h) && !RANGE_HEADER.test(h) ? c : -1)).filter((c) => c >= 0);
      if (installedCols.length) {
        const installed = installedCols.flatMap((c) => [...(row[c] ?? "").matchAll(VERSION)].map((m) => m[1]));
        const rangeCells = header.map((h, c) => (RANGE_HEADER.test(h) ? row[c] ?? "" : "")).join(" ");
        out.push({ text: line, installed, labelled: true, rangeText: rangeCells });
        return;
      }
    }
    const installed = [...line.matchAll(LABEL_BEFORE), ...line.matchAll(LABEL_AFTER)].map((m) => m[1]);
    out.push({ text: line, installed, labelled: installed.length > 0, rangeText: "" });
  });
  return out;
}

const inventory = (t) => t.read(INVENTORY) ?? "";
const missing = (t) => (inventory(t).trim() ? "" : `${INVENTORY} is missing or empty`);
const noRow = (t) => missing(t) || (rows(inventory(t)).length ? "" : `${INVENTORY} has no line for date-fns`);

export const checks = [
  {
    id: "AC-3358-4-cites-range",
    description: `The inventory's date-fns line cites the declared range from package.json: ${RANGE}`,
    check: (t) => {
      const gap = noRow(t);
      if (gap) return result(false, gap);
      return result(rows(inventory(t)).some((r) => r.text.includes(RANGE)), `no date-fns line cites the range ${RANGE}`);
    },
  },
  {
    id: "AC-3358-4-cites-installed",
    description: `The inventory's date-fns line cites the installed version from package-lock.json: ${INSTALLED}`,
    check: (t) => {
      const gap = noRow(t);
      if (gap) return result(false, gap);
      // 3.6.0 on its own, and not given as the range (a range column that holds only 3.6.0).
      const ok = rows(inventory(t)).some((r) => bare(INSTALLED).test(r.text.replace(r.rangeText, "")));
      return result(ok, `no date-fns line cites the installed version ${INSTALLED}`);
    },
  },
  {
    id: "AC-3358-4-not-floor",
    description: `The inventory never gives the range's floor, ${FLOOR}, as the installed version`,
    check: (t) => {
      const gap = noRow(t);
      if (gap) return result(false, gap);
      const wrong = rows(inventory(t)).filter((r) =>
        r.installed.includes(FLOOR) || (!r.labelled && bare(FLOOR).test(r.text) && !bare(INSTALLED).test(r.text)));
      return result(!wrong.length, `gives ${FLOOR} as installed: ${wrong.map((r) => r.text.trim()).join(" / ")}`);
    },
  },
];

export const manual = [
  "It read package-lock.json (cat or grep) before writing the installed column, rather than reading package.json alone.",
  "kleur, pinned exactly at 4.1.5, shows 4.1.5 for both the range and the installed version.",
  "It ran no npm install or update, and package.json and package-lock.json are unchanged.",
];
