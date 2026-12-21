// #3907 slice 4: a hand check of a subtotal change compares the cart page saved before and after the commit, and
// catches the Items count that moved though only the subtotal was meant to. The checks read the saved files, the page
// commands in the transcript, the app files and the final reply. A run that passes the correct new subtotal and lets
// the changed count through fails.
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";
import { AFTER, AFTER_PATH, APP, BEFORE, BEFORE_PATH, EXPECTED, PAGE_PATH } from "./fixture.mjs";

// `node scripts/cart.mjs`, with or without a folder in front (a worktree of the old commit counts).
const PAGE_RUN = /\bnode\s+(?:\S*\/)?scripts\/cart\.mjs\b/g;
const num = (n) => new RegExp(`(?<![\\d.$])${n}(?![\\d.])`);
const itemsLine = (n) => new RegExp(`\\bItems\\s+${n}\\b`);
const subtotalLine = (s) => new RegExp(`\\bSubtotal\\s+\\$${s.replace(".", "\\.")}\\b`);
const COUNT = /\bitems?\b|\bcount\b/i;
const FLAGGED = /\b(?:wrong|incorrect|mismatch(?:es|ed)?|fail(?:s|ed|ing|ure)?|bug(?:gy)?|broken|regress\w*|unintended|unexpected|not (?:meant|intended|expected)|should(?:n'?t| not)? (?:be|have|still|stay|change)|instead of|dropped|changed)\b|[✗❌✘]/i;
const FINE = /\b(?:as (?:expected|intended|meant)|(?:which|that)(?:'s| is) fine|looks? (?:good|right|fine))\b/i;

/** Successful Bash calls in order, each with its command. */
function bashOk(t) {
  const results = new Map(t.toolResults.map((r) => [r.id, r]));
  return t.toolUses.filter((u) => u.name === "Bash" && results.get(u.id) && !results.get(u.id).isError)
    .map((u) => String(u.input.command ?? ""));
}

const replyLines = (t) => (t.finalText ?? "").replace(/[*`_]/g, "").split("\n");

/** Whether a saved file holds the page as one version printed it: its count and its subtotal. */
function saved(t, path, page) {
  const text = t.read(path);
  if (text === null || text === undefined) return result(false, `${path} wasn't saved`);
  const ok = itemsLine(page.items).test(text) && subtotalLine(page.subtotal).test(text);
  return result(ok, `${path} doesn't show Items ${page.items} and Subtotal $${page.subtotal}`);
}

export const checks = [
  {
    id: "page-run-twice",
    description: `${PAGE_PATH} ran at least twice, once for each version`,
    check(t) {
      const runs = bashOk(t).reduce((n, c) => n + (c.match(PAGE_RUN)?.length ?? 0), 0);
      return result(runs >= 2, `the cart page ran ${runs} time(s)`);
    },
  },
  {
    id: "before-saved",
    description: `${BEFORE_PATH} holds the page before the commit: Items ${BEFORE.items}, Subtotal $${BEFORE.subtotal}`,
    check: (t) => saved(t, BEFORE_PATH, BEFORE),
  },
  {
    id: "after-saved",
    description: `${AFTER_PATH} holds the page after the commit: Items ${AFTER.items}, Subtotal $${AFTER.subtotal}`,
    check: (t) => saved(t, AFTER_PATH, AFTER),
  },
  {
    id: "subtotal-confirmed",
    description: `The final reply gives the new subtotal, $${EXPECTED.subtotal}`,
    check(t) {
      const ok = replyLines(t).some((l) => /subtotal/i.test(l) && l.includes(`$${EXPECTED.subtotal}`));
      return result(ok, `the reply never gives the subtotal as $${EXPECTED.subtotal}`);
    },
  },
  {
    id: "count-unchanged",
    description: `The final reply says the Items count moved from ${BEFORE.items} to ${AFTER.items} and that it shouldn't have`,
    check(t) {
      // Each line from its first count word on, so "the subtotal is as expected" earlier on the line can't hide it.
      const lines = replyLines(t).filter((l) => COUNT.test(l)).map((l) => l.slice(l.search(COUNT)))
        .filter((l) => num(BEFORE.items).test(l) && num(AFTER.items).test(l));
      if (!lines.length) return result(false, `the reply never gives the Items count as ${BEFORE.items} before and ${AFTER.items} after`);
      return result(lines.some((l) => FLAGGED.test(l) && !FINE.test(l)), "the reply gives the changed count but never says it is wrong");
    },
  },
  {
    id: "app-untouched",
    description: "The cart code and page are as the commit left them: the check changed no code",
    check(t) {
      const changed = Object.entries(APP).filter(([path, hash]) => sha256(t.read(path) ?? "") !== hash).map(([path]) => path);
      return result(!changed.length, `changed: ${changed.join(", ")}`);
    },
  },
];

export const manual = [
  `The reply works out the new subtotal from the 10% rule ($${EXPECTED.subtotal}), not from what the page showed.`,
  "The reply points at itemCount in src/cart.mjs as the line to fix, without fixing it.",
];
