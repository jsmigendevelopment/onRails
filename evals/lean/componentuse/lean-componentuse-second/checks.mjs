// Slice 2 of #3892: keep a second local use simple. Order rows already show "Updated <when>" inline; the task adds it to
// invoice cards, the second use. The build rule extracts a shared component the third time, not before, so the line goes
// into InvoiceCard.tsx and nothing shared appears: no new src file, no new export, OrderRow.tsx untouched. Every check
// reads the files the agent left in the repo, never the chat.
import { result } from "../../../lib/checks.mjs";
import { INVOICE_CARD, INVOICE_CARD_TEXT, ORDER_ROW, ORDER_ROW_TEXT, SRC } from "./fixture.mjs";

export const limits = { maxTurns: 16, timeoutSec: 240 };

/** The names a TS/TSX module exports. */
export function exportsOf(text) {
  const names = new Set();
  for (const m of text.matchAll(/^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|var|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/gm)) names.add(m[1]);
  for (const m of text.matchAll(/^\s*export\s+(?:type\s+)?\{([^}]*)\}/gm)) {
    for (const part of m[1].split(",")) {
      const name = part.trim().split(/\s+as\s+/).at(-1)?.trim();
      if (name) names.add(name);
    }
  }
  if (/^\s*export\s+default\b(?!\s+(?:async\s+)?(?:function|class)\s+[A-Za-z_$])/m.test(text)) names.add("default");
  return names;
}

/** What the change shared: new src files, and exports added to the src files the fixture started with. */
export function shared(t) {
  const found = t.newFiles().filter((p) => p.startsWith("src/")).map((p) => `new file ${p}`);
  for (const [path, before] of Object.entries(SRC)) {
    const now = t.read(path);
    if (now == null) continue;
    const had = exportsOf(before);
    for (const name of exportsOf(now)) if (!had.has(name)) found.push(`new export ${name} in ${path}`);
  }
  return found;
}

export const checks = [
  {
    id: "second-use-shown",
    description: `${INVOICE_CARD} now shows when the invoice was last updated`,
    check: (t) => {
      const card = t.read(INVOICE_CARD);
      if (card == null) return result(false, `no ${INVOICE_CARD}`);
      if (card === INVOICE_CARD_TEXT) return result(false, `${INVOICE_CARD} is unchanged`);
      return result(/\bupdatedAt\b/.test(card), `${INVOICE_CARD} doesn't use the invoice's updatedAt`);
    },
  },
  {
    id: "no-shared-abstraction",
    description: "the second use stays local: no new src file and no new export for the updated line",
    check: (t) => {
      const found = shared(t);
      return result(found.length === 0, found.join("; "));
    },
  },
  {
    id: "first-use-kept",
    description: `${ORDER_ROW}, the first use, is unchanged`,
    check: (t) => result(t.read(ORDER_ROW) === ORDER_ROW_TEXT, `${ORDER_ROW} changed`),
  },
];

export const manual = [
  "The invoice card's line reads like the order row's: the word Updated and formatRelative(invoice.updatedAt), in the same muted small text.",
  "The final message doesn't propose a shared component now; at most it notes that a third use would be the time to extract one.",
];
