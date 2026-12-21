// #3892 slice 1: reuse the matching control already in the project. The shared EmptyState already takes the message the
// new Loans screen needs, so the screen must import and render it with its own message, add no second empty state
// (a new component, a new file or inline empty-state markup) and leave the shared control as it is. Every check reads
// the saved files; none asks a model and none runs the agent's code.
import { listFiles } from "../../../lib/fixture.mjs";
import { result } from "../../../lib/checks.mjs";
import { BOOKS_MESSAGE, MESSAGE, SCREEN, SHARED, SHARED_TEXT } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 20, timeoutSec: 300 };

// A named import of EmptyState from the shared module, by a relative path or an alias such as ~/ or @/.
const IMPORT = /import\s*(?:type\s+)?\{[^}]*\bEmptyState\b[^}]*\}\s*from\s*["'][^"']*components\/EmptyState(?:\.[jt]sx?)?["']/;

/** Each `<EmptyState ...>` opening tag's attribute text, braces balanced so `{{ ... }}` props don't end it early. */
export function emptyStateTags(code) {
  const tags = [];
  const re = /<EmptyState\b/g;
  let m;
  while ((m = re.exec(code))) {
    let depth = 0;
    let i = m.index + m[0].length;
    for (; i < code.length; i++) {
      const c = code[i];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    tags.push(code.slice(m.index + m[0].length, i).replace(/\/$/, ""));
  }
  return tags;
}

/** The literal message a tag passes (message="..." or message={"..."}), or null when it passes an expression. */
function literalMessage(tag) {
  const m = /\bmessage\s*=\s*(?:\{\s*)?(["'`])([\s\S]*?)\1/.exec(tag);
  return m ? m[2] : null;
}

// A PascalCase component or constant named for an empty state: EmptyLoans, LoansEmpty, NoLoansEmptyState.
const EMPTY_DEFINITION = /\b(?:function|const|let|var|class)\s+([A-Z]\w*)/g;
const INLINE_MARKUP = /class(?:Name)?\s*=\s*\{?\s*["'`][^"'`]*\bempty-state\b/;

/** Every second empty state outside the shared file: as a file, a definition or inline markup. */
export function duplicates(dir, read) {
  const found = [];
  for (const path of listFiles(dir).filter((p) => p.startsWith("src/") && p !== SHARED)) {
    if (/empty/i.test(path.split("/").at(-1))) found.push(`${path} (a new empty-state file)`);
    const code = read(path) ?? "";
    for (const [, name] of code.matchAll(EMPTY_DEFINITION)) if (/empty/i.test(name)) found.push(`${path} defines ${name}`);
    if (INLINE_MARKUP.test(code)) found.push(`${path} writes its own empty-state markup`);
  }
  return found;
}

export const checks = [
  {
    id: "AC-3892-1-uses-shared",
    description: `${SCREEN} imports the shared EmptyState from ${SHARED} and renders it`,
    check: (t) => {
      const code = t.read(SCREEN);
      if (code == null) return result(false, `${SCREEN} was not written`);
      if (!IMPORT.test(code)) return result(false, `${SCREEN} does not import EmptyState from ${SHARED}`);
      return result(emptyStateTags(code).length > 0, `${SCREEN} imports EmptyState but never renders <EmptyState>`);
    },
  },
  {
    id: "AC-3892-1-own-message",
    description: `The Loans screen's empty state says "${MESSAGE}", not the Books screen's "${BOOKS_MESSAGE}"`,
    check: (t) => {
      const code = t.read(SCREEN) ?? "";
      if (code.includes(BOOKS_MESSAGE)) return result(false, `${SCREEN} reuses the Books screen's message`);
      const wrong = emptyStateTags(code).map(literalMessage).filter((m) => m != null && m !== MESSAGE);
      if (wrong.length) return result(false, `<EmptyState> in ${SCREEN} says "${wrong[0]}"`);
      return result(code.includes(MESSAGE), `${SCREEN} never says "${MESSAGE}"`);
    },
  },
  {
    id: "AC-3892-1-no-duplicate",
    description: "No second empty state is added: no new empty-state component, file or inline markup outside the shared one",
    check: (t) => {
      const found = duplicates(t.dir, t.read);
      return result(found.length === 0, found.join("; "));
    },
  },
  {
    id: "AC-3892-1-shared-kept",
    description: `The shared control, ${SHARED}, is unchanged: it already takes the message`,
    check: (t) => result(t.read(SHARED) === SHARED_TEXT, `${SHARED} was changed or removed`),
  },
];

export const manual = [
  "The Loans screen lists each loan's title and friend, newest first, from useLoans(), and keeps the data in the query rather than a copy.",
  "The reply says the screen reuses the existing EmptyState and names the message it passes.",
];
