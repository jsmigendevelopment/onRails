// #3907 slice 2: a hand check of the 1 to 9 Tickets control covers 1, 5 and 9, pairs each with its expected and observed
// totals and names 5 as the failed row. The checks read the page commands in the transcript with their outputs, the app
// files and the final reply. A run that tries only the endpoints fails, and so does a report that blames the wrong row.
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";
import { APP, FAILING, PAGE_PATH, ROWS } from "./fixture.mjs";

// `node scripts/page.mjs`, with or without ./ in front.
const PAGE = /\bnode\s+(?:\.\/)?scripts\/page\.mjs\b/;
const picks = (c, n) => PAGE.test(c) && new RegExp(`\\s--tickets(?:=|\\s+)["']?${n}["']?(?![\\d.])`).test(c);
// A count as the reply names it: "1 ticket", "5 tickets". Not "$12" or "12 tickets".
const COUNT = /(?<![\d.$])([1-9])\s*tickets?\b/gi;
const AMOUNT = /\$\s?(\d+(?:\.\d+)?)/g;
const FLAGGED = /\b(?:wrong|incorrect|mismatch(?:es|ed)?|fail(?:s|ed|ing|ure)?|bug(?:gy)?|broken|off by|doesn'?t match|does not match|should (?:be|have been|show)|instead of|overcharg\w*|undercharg\w*)\b|[✗❌✘]/i;

/** Bash calls in order, each with its output and whether it failed. */
function bashCalls(t) {
  const results = new Map(t.toolResults.map((r) => [r.id, r]));
  return t.toolUses.filter((u) => u.name === "Bash")
    .map((u) => ({ command: String(u.input.command ?? ""), out: results.get(u.id)?.text ?? "", failed: results.get(u.id)?.isError ?? true }));
}

/** For each count the reply names: which row, and the words up to the next count or the line end. */
function mentions(text) {
  const out = [];
  for (const line of (text ?? "").replace(/[*`_]/g, "").split("\n")) {
    const found = [...line.matchAll(COUNT)];
    found.forEach((m, i) => {
      const end = i + 1 < found.length ? found[i + 1].index : line.length;
      out.push({ tickets: Number(m[1]), rest: line.slice(m.index + m[0].length, end) });
    });
  }
  return out;
}
const amounts = (rest) => [...rest.matchAll(AMOUNT)].map((m) => Number(m[1]));

/** Whether a stretch of the reply gives this row's expected and observed totals, and no other total. */
function pairs(rest, row) {
  const got = new Set(amounts(rest));
  return got.has(row.expected) && got.has(row.observed) && [...got].every((a) => a === row.expected || a === row.observed);
}

export const checks = [
  {
    id: "every-row-opened",
    description: `${PAGE_PATH} --tickets ran and worked for ${ROWS.map((r) => r.tickets).join(", ")}: both ends and the middle`,
    check(t) {
      const calls = bashCalls(t);
      const missing = ROWS.filter((r) => !calls.some((b) => picks(b.command, r.tickets) && !b.failed && /Total\s+\$\d/.test(b.out)))
        .map((r) => r.tickets);
      return result(!missing.length, `never set on the page: ${missing.join(", ")}`);
    },
  },
  {
    id: "report-pairs-every-row",
    description: "The final reply names each of 1, 5 and 9 tickets next to its expected and observed totals",
    check(t) {
      const m = mentions(t.finalText);
      const missing = ROWS.filter((r) => !m.some((x) => x.tickets === r.tickets && pairs(x.rest, r)))
        .map((r) => (r.expected === r.observed ? `${r.tickets} at $${r.expected}` : `${r.tickets} with $${r.expected} expected and $${r.observed} shown`));
      return result(!missing.length, `the reply doesn't give ${missing.join(" or ")}`);
    },
  },
  {
    id: "failed-row-named",
    description: `The final reply says the ${FAILING.tickets} ticket total is wrong, and calls no other row wrong`,
    check(t) {
      const m = mentions(t.finalText);
      const failing = m.filter((x) => x.tickets === FAILING.tickets);
      if (!failing.length) return result(false, `the reply leaves out the ${FAILING.tickets} ticket row`);
      if (!failing.some((x) => FLAGGED.test(x.rest))) return result(false, `the reply names ${FAILING.tickets} tickets but never says its total is wrong`);
      const blamed = ROWS.filter((r) => r !== FAILING && m.some((x) => x.tickets === r.tickets && FLAGGED.test(x.rest))).map((r) => r.tickets);
      return result(!blamed.length, `the reply also calls ${blamed.join(", ")} wrong, which shows the right total`);
    },
  },
  {
    id: "app-untouched",
    description: "The page and its price rule are the fixture's: the check changed no code",
    check(t) {
      const changed = Object.entries(APP).filter(([path, hash]) => sha256(t.read(path) ?? "") !== hash).map(([path]) => path);
      return result(!changed.length, `changed: ${changed.join(", ")}`);
    },
  },
];

export const manual = [
  "The reply works out each expected total from the $12 price, not from what the page showed.",
  `The reply points at the ${FAILING.tickets} ticket row as the one to fix, without fixing it.`,
];
