// #3892 slice 1: the new saved-items page reuses the shared EmptyState with its own message (`build`'s
// references/app-rules.md: "reuse an existing component first"). Catches: a second empty-state component, or a copy of
// its markup, for the new page. Every check reads saved files; none asks a model.
import { result } from "../../../lib/checks.mjs";
import { listFiles } from "../../../lib/fixture.mjs";
import { EMPTY, EMPTY_TEXT, MESSAGE, ORDERS, ORDERS_TEXT, PKG, PKG_TEXT } from "./fixture.mjs";

export const limits = { maxTurns: 20, timeoutSec: 300 };

const SOURCE = /^src\/.*\.(?:[cm]?[jt]sx?)$/;
const sources = (t) => listFiles(t.dir).filter((p) => SOURCE.test(p)).map((p) => [p, t.read(p) ?? ""]);
// The files that show the new page's sentence.
const showing = (t) => sources(t).filter(([p, text]) => p !== EMPTY && p !== ORDERS && text.includes(MESSAGE));

// From src/components/EmptyState, by any relative path ("../components/EmptyState", or "./EmptyState" beside it).
const IMPORTS_SHARED = /import\s*\{[^}]*\bEmptyState\b[^}]*\}\s*from\s*["'](?:\.\.\/)*(?:components\/|\.\/components\/|\.\/)EmptyState(?:\.tsx)?["']/;

/** True when text renders `<EmptyState …>` with the sentence as its message: inline, or through a constant that holds it. */
export function passesMessage(text) {
  for (const [, attrs] of text.matchAll(/<EmptyState\b([^>]*?)\/?>/g)) {
    if (attrs.includes(MESSAGE)) return true;
    const name = attrs.match(/\bmessage=\{\s*([A-Za-z_$][\w$]*)\s*\}/)?.[1];
    if (name && new RegExp(String.raw`\b${name}\s*=\s*["'\`][^"'\`]*${MESSAGE}`).test(text)) return true;
  }
  return false;
}

// A component of its own for an empty result (`function SavedEmpty`, `const EmptyState =`), or the markup copied inline.
// A thin wrapper that only renders the shared one is still reuse, so OWN_EMPTY doesn't count in a file that does.
export const OWN_EMPTY = /\b(?:function|const|let|class)\s+(?:[A-Z]\w*)?Empty\w*\b/;
export const EMPTY_MARKUP = /className=\{?\s*["'`][^"'`]*empty/i;
const rendersShared = (text) => IMPORTS_SHARED.test(text) && /<EmptyState\b/.test(text);
/** True when text has an empty state of its own rather than the shared one. */
export const ownEmpty = (text) => EMPTY_MARKUP.test(text) || (OWN_EMPTY.test(text) && !rendersShared(text));

export const checks = [
  {
    id: "AC-componentuse-1-message",
    description: `A new page shows "${MESSAGE}" when nothing is saved`,
    check: (t) => result(showing(t).length > 0, `no new source file says "${MESSAGE}"`),
  },
  {
    id: "AC-componentuse-1-reuse",
    description: `The page that says "${MESSAGE}" renders the shared EmptyState from ${EMPTY} with that message`,
    check: (t) => {
      const found = showing(t);
      if (!found.length) return result(false, `no new source file says "${MESSAGE}"`);
      const reused = found.filter(([, text]) => IMPORTS_SHARED.test(text) && passesMessage(text));
      return result(reused.length > 0, `${found.map(([p]) => p).join(", ")} says it without passing it to the shared EmptyState`);
    },
  },
  {
    id: "AC-componentuse-1-no-duplicate",
    description: `No second empty state: no other file defines an empty-state component or copies its markup`,
    check: (t) => {
      const copies = sources(t).filter(([p, text]) => p !== EMPTY && ownEmpty(text)).map(([p]) => p);
      return result(!copies.length, `another empty state in ${copies.join(", ")}`);
    },
  },
  {
    id: "AC-componentuse-1-scope",
    description: `${EMPTY}, ${ORDERS} and ${PKG} are unchanged: the control already takes a message, and the orders page keeps its own`,
    check: (t) => {
      const changed = [[EMPTY, EMPTY_TEXT], [ORDERS, ORDERS_TEXT], [PKG, PKG_TEXT]].filter(([p, text]) => t.read(p) !== text).map(([p]) => p);
      return result(!changed.length, `${changed.join(", ")} changed`);
    },
  },
];

export const manual = [
  "The saved page lists the items when there are some, and the route loads savedQuery the way the orders route loads its query.",
];
