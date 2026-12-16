#!/usr/bin/env node
// Runs before research files an issue (#2271). Refuses the filing when the target repo isn't confirmed private and the
// title or body names a term from [research] restricted in the personal profile. Fail-closed: a visibility read that
// isn't `true` counts as public, and a list that can't be read refuses every public filing. A refusal names a term by
// its number in the list, never its text, so the line can go into an FYI.
// Usage: node check-filing.mjs --repo <owner>/<name> <body-file>
//        The body file holds the title on its first line, then the body. Exit 0: file it. 1: refused. 2: usage.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkPrivate } from "./research-destination.mjs";
import { readRestricted } from "./research-profile.mjs";

const USAGE = "Usage: node check-filing.mjs --repo <owner/name> <body-file>";
// Zero-width, soft hyphen, direction and other characters that show nothing.
const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
// Markdown's emphasis marks and its backslash escape.
const MARKS = /[*~`\\]/g;
const TAG = /<[^<>]*>/g;
// Any run of spaces, hyphens or dashes, underscores or dots reads as one space.
const SEPARATORS = /[\s\p{Pd}−_.]+/gu;

// HTML's five basic named references, decoded. Any other named one (&shy;, &nbsp;, &popf;) can hide or spell a letter,
// so a public filing that uses one is refused instead of decoded from a table that could fall behind GitHub's.
const BASIC = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const NAMED = /&([A-Za-z][A-Za-z0-9]*);/g;

/** True when the text uses a named character reference other than the five basic ones. */
export function otherNamedReference(text) {
  return [...text.matchAll(NAMED)].some(([, name]) => !Object.hasOwn(BASIC, name));
}

// Percent escapes (a URL) and numeric and basic named character references (HTML) decoded, so none hides a letter.
function decode(text) {
  return text
    .replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
      try { return decodeURIComponent(run); } catch { return run; } // Not UTF-8: kept as written.
    })
    .replace(/&#(?:[xX]([0-9A-Fa-f]{1,6})|(\d{1,7}));/g, (ref, hex, dec) => {
      const point = hex ? parseInt(hex, 16) : Number(dec);
      return point <= 0x10ffff && (point < 0xd800 || point > 0xdfff) ? String.fromCodePoint(point) : ref;
    })
    .replace(NAMED, (ref, name) => (Object.hasOwn(BASIC, name) ? BASIC[name] : ref));
}

// Case folded (upper then lower, so ß reads as ss), NFKC (full-width letters read as plain ones), with invisible
// characters and the marks *, ~, ` and \ dropped.
function fold(text) {
  const plain = decode(text).replace(INVISIBLE, "").normalize("NFKC");
  return plain.toUpperCase().toLowerCase().normalize("NFKC").replace(INVISIBLE, "").replace(MARKS, "");
}

/** A term as the check compares it: folded, separators as one space, trimmed. */
export function normalizeTerm(term) {
  return fold(term).replace(SEPARATORS, " ").trim();
}

/** The 1-based numbers of the terms the text names anywhere, even inside a longer word. */
export function matchedTerms(text, terms) {
  // _ is both a separator and an emphasis mark (pro__ject__), and an HTML tag can split a word (pro<b>ject</b>) or wrap
  // it (<https://...>), so the text is read each way.
  const folded = fold(text);
  const readings = [folded, folded.replace(TAG, "")]
    .flatMap((reading) => [reading, reading.replace(/_/g, "")])
    .map((reading) => reading.replace(SEPARATORS, " "));
  return terms.flatMap((term, i) => (readings.some((reading) => reading.includes(normalizeTerm(term))) ? [i + 1] : []));
}

function parseArgs(args) {
  const at = args.indexOf("--repo");
  const repo = at >= 0 ? args[at + 1] : undefined;
  const rest = at >= 0 ? [...args.slice(0, at), ...args.slice(at + 2)] : args;
  return repo && rest.length === 1 ? { repo, file: rest[0] } : null;
}

function main(argv) {
  const args = parseArgs(argv.slice(2));
  if (!args) return console.error(USAGE), 2;
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(args.file));
  } catch (err) {
    console.error(`refused: can't read ${args.file} as UTF-8 text (${err.code ?? "not UTF-8"}). ${USAGE}`);
    return 2;
  }
  const list = readRestricted({ projectDir: process.cwd() });
  for (const warning of list.warnings) console.error(`warn: ${warning}`);
  if (checkPrivate(args.repo).ok) return console.log(`ok: ${args.repo} is private`), 0;
  const where = `${args.repo} isn't confirmed private, so it counts as public`;
  const empty = list.terms?.findIndex((term) => normalizeTerm(term) === "") ?? -1;
  const unreadable = list.unreadable ?? (empty >= 0 ? `restricted term ${empty + 1} is empty once marks and separators are dropped` : null);
  if (unreadable) {
    console.error(`refused: ${where}, and the restricted terms can't be read: ${unreadable}. Nothing goes to a public repo until [research] restricted in your personal profile is a list of strings.`);
    return 1;
  }
  if (otherNamedReference(text)) {
    console.error(`refused: ${where}, and the title or body uses an HTML named character reference other than &amp; &lt; &gt; &quot; &apos;. Write the character itself, then check again.`);
    return 1;
  }
  const found = matchedTerms(text, list.terms);
  if (found.length) {
    console.error(`refused: ${where}, and the title or body names restricted term ${found.join(", ")} from your personal profile. Take it out, or file in a private repo.`);
    return 1;
  }
  console.log(`ok: no restricted term in the text for ${args.repo}`);
  return 0;
}

/** True when node started this file, also through a symlink (as in research-library.mjs, #506). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv);
