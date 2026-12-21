#!/usr/bin/env node
// Runs before research files an issue (#2271). Refuses the filing when the target repo isn't confirmed private and the
// title or body names a term from [research] restricted in the personal profile. Fail-closed: a visibility read that
// isn't `true` counts as public, and a list that can't be read refuses every public filing. A refusal names a term by
// its number in the list, never its text, so the line can go into an FYI.
// Usage: node check-filing.mjs --repo <owner>/<name> <body-file>
//        The body file holds the title on its first line, then the body. Exit 0: file it. 1: refused. 2: usage.
//        node check-filing.mjs --repo <owner>/<name> --draft <draft.json> [--allow <https-prefix>]...
//        Structured draft mode (#3634, public-draft.mjs): the draft always counts as public, so visibility is never read
//        and nothing is posted. Every field, link and attachment is scanned with the restricted list and the private-name
//        scanner, and every link and source must sit under https://github.com/<repo>/ or an --allow prefix.
import { readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { load as loadPrivateNames } from "../../ask/scripts/private-names.mjs";
import { validateDraft } from "./public-draft.mjs";
import { checkPrivate } from "./research-destination.mjs";
import { readRestricted } from "./research-profile.mjs";

const USAGE = "Usage: node check-filing.mjs --repo <owner/name> <body-file>  |  --repo <owner/name> --draft <draft.json> [--allow <https-prefix>]...";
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
  const out = { allow: [] };
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (!["--repo", "--draft", "--allow"].includes(flag)) { rest.push(flag); continue; }
    const value = args[++i];
    if (value === undefined || value.startsWith("--")) return null;
    if (flag === "--allow") out.allow.push(value);
    else if (out[flag.slice(2)] !== undefined) return null;
    else out[flag.slice(2)] = value;
  }
  if (!out.repo) return null;
  if (out.draft !== undefined) return rest.length === 0 ? out : null;
  return rest.length === 1 && out.allow.length === 0 ? { repo: out.repo, file: rest[0] } : null;
}

const REPO_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

// Draft mode: the export is public by definition, so it never asks GitHub and never posts.
function checkDraft(args) {
  if (!REPO_NAME.test(args.repo)) return console.error(`refused: "${args.repo}" is not owner/name. ${USAGE}`), 2;
  const bad = args.allow.find((prefix) => !/^https:\/\/[^/\s]+/i.test(prefix));
  if (bad !== undefined) return console.error(`refused: --allow takes an https:// prefix. ${USAGE}`), 2;
  let draft;
  try {
    draft = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(args.draft)));
  } catch (err) {
    console.error(`refused: can't read ${args.draft} as a UTF-8 JSON draft (${err.code ?? err.name}). ${USAGE}`);
    return 2;
  }
  const list = readRestricted({ projectDir: process.cwd() });
  for (const warning of list.warnings) console.error(`warn: ${warning}`);
  const empty = list.terms?.findIndex((term) => normalizeTerm(term) === "") ?? -1;
  const unreadable = list.unreadable ?? (empty >= 0 ? `restricted term ${empty + 1} is empty once marks and separators are dropped` : null);
  if (unreadable) {
    console.error(`refused: a public draft needs a readable restricted list: ${unreadable}. Make [research] restricted in your personal profile a list of strings.`);
    return 1;
  }
  let matcher;
  try {
    matcher = loadPrivateNames();
  } catch {
    console.error("refused: the private-name list exists but can't be read, so the draft can't be shown clean.");
    return 1;
  }
  const allow = [`https://github.com/${args.repo}/`, ...args.allow];
  const problems = validateDraft(draft, {
    terms: list.terms, matcher, allow, baseDir: dirname(resolve(args.draft)), restrictedHit: matchedTerms, otherNamedReference,
  });
  if (problems.length) {
    console.error(`refused: the draft for ${args.repo} can't be exported:`);
    for (const problem of problems) console.error(`- ${problem}`);
    return 1;
  }
  console.log(`ok: the draft for ${args.repo} is exportable. Nothing was posted.`);
  return 0;
}

function main(argv) {
  const args = parseArgs(argv.slice(2));
  if (!args) return console.error(USAGE), 2;
  if (args.draft !== undefined) return checkDraft(args);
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
