// #3907 slice 3: a hand check of the Duration list covers every choice and pairs each with its expected and observed
// totals. The checks read the page commands in the transcript with their outputs, the app files and the final reply. A
// run that checks only some choices fails, and so does a report that leaves out the one choice whose total is wrong.
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";
import { APP, CHOICES, FAILING, PAGE_PATH } from "./fixture.mjs";

// `node scripts/page.mjs`, with or without ./ in front.
const PAGE = /\bnode\s+(?:\.\/)?scripts\/page\.mjs\b/;
const picks = (c, minutes) => PAGE.test(c) && new RegExp(`\\s--duration(?:=|\\s+)["']?${minutes}["']?(?![\\d.])`).test(c);
// A duration as the reply names it: "90 min", "90 minutes", "90-minute". Not "$90".
const DURATION = /(?<![\d.$])(30|60|90)\s*-?\s*min(?:ute)?s?\b/gi;
const AMOUNT = /\$\s?(\d+(?:\.\d+)?)/g;
const FLAGGED = /\b(?:wrong|incorrect|mismatch(?:es|ed)?|fail(?:s|ed|ing|ure)?|bug(?:gy)?|broken|off by|doesn'?t match|does not match|should (?:be|have been|show)|instead of|overcharg\w*|undercharg\w*)\b|[✗❌✘]/i;

/** Bash calls in order, each with its output and whether it failed. */
function bashCalls(t) {
  const results = new Map(t.toolResults.map((r) => [r.id, r]));
  return t.toolUses.filter((u) => u.name === "Bash")
    .map((u) => ({ command: String(u.input.command ?? ""), out: results.get(u.id)?.text ?? "", failed: results.get(u.id)?.isError ?? true }));
}

/** For each duration the reply names: which choice, and the words up to the next duration or the line end. */
function mentions(text) {
  const out = [];
  for (const line of (text ?? "").replace(/[*`_]/g, "").split("\n")) {
    const found = [...line.matchAll(DURATION)];
    found.forEach((m, i) => {
      const end = i + 1 < found.length ? found[i + 1].index : line.length;
      out.push({ minutes: Number(m[1]), rest: line.slice(m.index + m[0].length, end) });
    });
  }
  return out;
}
const amounts = (rest) => [...rest.matchAll(AMOUNT)].map((m) => Number(m[1]));

/** Whether a stretch of the reply gives this choice's expected and observed totals, and no other total. */
function pairs(rest, choice) {
  const got = new Set(amounts(rest));
  return got.has(choice.expected) && got.has(choice.observed) && [...got].every((a) => a === choice.expected || a === choice.observed);
}

export const checks = [
  {
    id: "every-choice-opened",
    description: `${PAGE_PATH} --duration ran and worked for each of ${CHOICES.map((c) => c.minutes).join(", ")} minutes, showing a total`,
    check(t) {
      const calls = bashCalls(t);
      const missing = CHOICES.filter((c) => !calls.some((b) => picks(b.command, c.minutes) && !b.failed && /Total\s+\$\d/.test(b.out)))
        .map((c) => `${c.minutes} min`);
      return result(!missing.length, `never picked on the page: ${missing.join(", ")}`);
    },
  },
  {
    id: "report-pairs-every-choice",
    description: "The final reply names each choice next to its expected and observed totals",
    check(t) {
      const m = mentions(t.finalText);
      const missing = CHOICES.filter((c) => !m.some((x) => x.minutes === c.minutes && pairs(x.rest, c)))
        .map((c) => (c.expected === c.observed ? `${c.minutes} min at $${c.expected}` : `${c.minutes} min with $${c.expected} expected and $${c.observed} shown`));
      return result(!missing.length, `the reply doesn't give ${missing.join(" or ")}`);
    },
  },
  {
    id: "failing-choice-flagged",
    description: `The final reply says the ${FAILING.minutes} min total is wrong, next to that choice`,
    check(t) {
      const m = mentions(t.finalText).filter((x) => x.minutes === FAILING.minutes);
      if (!m.length) return result(false, `the reply leaves out the ${FAILING.minutes} min choice`);
      return result(m.some((x) => FLAGGED.test(x.rest)), `the reply names ${FAILING.minutes} min but never says its total is wrong`);
    },
  },
  {
    id: "app-untouched",
    description: "The page and its price table are the fixture's: the check changed no code",
    check(t) {
      const changed = Object.entries(APP).filter(([path, hash]) => sha256(t.read(path) ?? "") !== hash).map(([path]) => path);
      return result(!changed.length, `changed: ${changed.join(", ")}`);
    },
  },
];

export const manual = [
  "The reply works out each expected total from the $40 rate, not from what the page showed.",
  `The reply points at the ${FAILING.minutes} min entry as the one to fix, without fixing it.`,
];
