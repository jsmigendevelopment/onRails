#!/usr/bin/env node
// Checks that an issue which adds a refusal also says what happens to every other input (the issues skill, #747):
// default deny. An issue with an AC whose THEN refuses, blocks, hides or exits non-zero on an input needs an AC
// whose WHEN names the rest ("not on the allowed list", "any other", "unknown", "not listed") and whose THEN refuses.
// Read only: it writes nothing. The consistency check runs it (check 13).
// Usage:  gh issue list --limit 200 --json id,number,title,author,body | node .agents/skills/ask/scripts/edit-data.mjs | node check-gate-acs.mjs --github    issues on stdin
//         node check-gate-acs.mjs docs/issues/*.md     issue files, before GitHub; a `Status: done` file is skipped (a GitHub body never is)
// Exit 0: no issue has a refusing AC without a covering one. Exit 1: one line per such issue, naming its first
// refusing AC. Exit 2: the input can't be read, holds no issue, or an issue has no AC line the reader can take.
// It fails closed: an unreadable issue is never a pass. What satisfies it is exact (docs/decisions/747-1.md).
import { readTrustedIssues } from "../../ask/scripts/github-records.mjs";
import { readFileSync, realpathSync } from "node:fs";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAcTags } from "./ac-tags.mjs";

// An AC line: an optional list mark, checkbox and `auto`/`agent` tag, then AC-<id>, an optional (auto), a colon or dash,
// then the text. An "AC-1" in the middle of a sentence, or at its start with no colon, is a mention, not an AC.
const AC_START = /^[ \t]*(?:[-*+][ \t]+|\d+[.)][ \t]+)?(?:\[[ xX]\][ \t]*)?(?:[`*_]*(auto|agent)[`*_]*[ \t:·-]*)?[*_`]*AC-([A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)(?![A-Za-z0-9])[*_`]*[ \t]*(?:[(\[](auto|agent)[)\]][*_`]*[ \t]*)?(?:[:：.—–-][ \t]*|(?=when\b))(.*)$/i;
const BLOCK_START = /^[ \t]*(?:#|[-*+][ \t]|\d+[.)][ \t])/;
const WHEN_THEN = /^when\b(.*?)\bthen\b(.*)$/is;

// What a refusing THEN says: the issue's words (refuses, blocks, hides, exits non-zero) and their near synonyms.
const wordsRe = (alternatives) => new RegExp(String.raw`(?<![\p{L}-])(?:${alternatives.join("|")})(?![\p{L}-])`, "giu");
const BASE_REFUSALS = [
  String.raw`refus(?:e|es|ed|ing|al)`, String.raw`block(?:s|ed|ing)?`, String.raw`reject(?:s|ed|ing)?`,
  String.raw`den(?:y|ies|ied)`, String.raw`forbid(?:s|den)?`, String.raw`disallow(?:s|ed)?`, String.raw`hid(?:e|es|den)`,
  String.raw`fail(?:s|ed)?`, String.raw`prints?\s+nothing`, String.raw`nothing\s+(?:is\s+)?(?:printed|shown|written)`,
  String.raw`(?:is|are)\s+not\s+(?:printed|shown|written|allowed)`, String.raw`never\s+(?:prints?|shows?|writes?)`,
  String.raw`exits?\s+(?:with\s+)?(?:code\s+|status\s+)?(?:non-?zero|[1-9]\d*)`, String.raw`exit\s+(?:code\s+|status\s+)?(?:is\s+)?(?:non-?zero|[1-9]\d*)`,
];
// More words that mark an AC as refusing. They go on the detecting list only, never the covering one, so a wider list
// can only flag more issues (the gate rule). "errors" is the verb here, not the noun after "no", "without" or a number ("reports 0 errors").
const MORE_REFUSALS = [
  String.raw`(?<!\b(?:no|any|without|zero|with|of|the|more|fewer|all|new|some|many|few|these|those|its|their|same|type|lint|syntax|\d+)\s)errors`,
  String.raw`exits?\s+with\s+an?\s+error`, String.raw`(?:returns?|responds?\s+with)\s+(?:an?\s+)?(?:http\s+)?(?:status\s+)?(?:code\s+)?(?:4\d\d|4xx)`,
  String.raw`(?:is|are)\s+not\s+(?:accepted|permitted)`, String.raw`(?:isn|aren)['’]t\s+(?:accepted|permitted|allowed|printed|shown|written)`,
  String.raw`abort(?:s|ed|ing)?`, String.raw`can(?:not|['’]t)\s+continue`, String.raw`(?:does\s+not|doesn['’]t)\s+print`, String.raw`(?:is|are|gets?)\s+redacted`,
];
const REFUSES = wordsRe(BASE_REFUSALS); // what a covering AC's THEN must say
const REFUSES_ANY = wordsRe([...BASE_REFUSALS, ...MORE_REFUSALS]); // what marks an AC as refusing
// A negation, then up to three words, then the refusal word ("not refused", "never blocks", "doesn't refuse", "no flag is
// refused"). These two patterns find where such a lead-in starts; `leadInEnds` says where it ends.
const NEGATION = /(?:(?<![\p{L}])(?:not|never|no|nor|without)|n['’]t)(?=\s)/giu;
// "accepted rather than refused", "runs instead of failing": the word names what does not happen.
const INSTEAD = /(?<![\p{L}])(?:rather\s+than|instead\s+of)(?=\s)/giu;
// A quoted, backticked or fenced span is a mention of a word, not the AC's result. It is swapped for a mark.
const SPANS = /```[\s\S]*?```|`[^`]*`|"[^"]*"|“[^”]*”/g;
const MARK = "";

// What names "every other input" in a WHEN: an allowed-list phrase, a quantified rest, or an unknown/unlisted input.
const CATCH_ALL = [
  /\bnot\s+(?:on|in|among|one\s+of|part\s+of|inside)\s+(?:the|an?|that|this|its|any)\s+(?:[\w-]+\s+){0,3}(?:list|allowlist|allow-list|template|set|names|keys|values|flags|inputs)\b/i,
  /\b(?:any|every|all|each)\s+(?:other|remaining|unlisted|unknown|unrecognized|unrecognised|unsupported|unexpected)\b/i,
  /\b(?:anything|everything)\s+else\b/i,
  /\b(?:unknown|unlisted|unrecognized|unrecognised|unsupported|unexpected)\b/i,
  /\bnot\s+(?:listed|allowed|known|recognized|recognised|approved|permitted|supported)\b/i,
];

// What the issue says itself: comments, fenced blocks and quotes are examples or someone else's words.
const FENCE = /^ {0,3}((`|~)\2{2,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1\2*[ \t]*$|(?![\s\S]))/gm;
const QUOTE = /^[ \t]*>.*$/gm;
const INDENTED = /^(?: {4}| {0,3}\t).*/;
const COMMENT = /<!--[\s\S]*?-->/g;
const STATUS = /^[ \t]*(?:[-*+][ \t]+)?\**status\**[ \t]*:\**[ \t]*([a-z-]+)/im;
// The gate keeps main's headings. Readiness also recognizes hyphenated scope labels at the end of a heading or before a colon.
const SCOPE_HEADING = /^[ \t]*#{1,6}\s*(?:out of scope|not in scope|non-goals?)\b/i;
const READINESS_SCOPE_HEADING = /^[ \t]*#{1,6}\s*(?:(?:out of scope|not in scope|non-goals?)\b|out-of-scope(?=[ \t]*(?::|$)|[ \t]+#+[ \t]*$))/i;
// Indented code needs a blank line (or the start) before it. Otherwise it continues a paragraph or list item.
function startsIndentedCode(text, offset) {
  const lines = text.slice(0, offset).split("\n");
  lines.pop();
  while (lines.length && INDENTED.test(lines[lines.length - 1])) lines.pop();
  return lines.length === 0 || lines[lines.length - 1].trim() === "";
}
// A backtick run closes only on a run of the same length, and a code span ends at a blank line.
function codeSpanEnd(text, start) {
  let run = 1;
  while (text[start + run] === "`") run += 1;
  let i = start + run;
  while (i < text.length) {
    if (text[i] === "\n" && /^\n[ \t]*(?:\n|$)/.test(text.slice(i))) return -1;
    if (text[i] !== "`") { i += 1; continue; }
    let end = i;
    while (text[end] === "`") end += 1;
    if (end - i === run) return end;
    i = end;
  }
  return -1;
}
// Readiness reads the issue as Markdown: fences, indented code, quotes and comments are not the issue's own words.
function stripExamples(text, commentCuts, strict) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (i === 0 || text[i - 1] === "\n") {
      const eol = text.indexOf("\n", i);
      const line = text.slice(i, eol < 0 ? text.length : eol);
      FENCE.lastIndex = i;
      const fence = FENCE.exec(text);
      const skip = fence?.index === i ? i + fence[0].length
        : (INDENTED.test(line) && startsIndentedCode(text, i)) || /^[ \t]*>/.test(line) ? i + line.length : -1;
      if (skip >= 0) { i = skip; continue; }
    }
    if (text[i] === "`") {
      const end = codeSpanEnd(text, i);
      let run = i;
      while (text[run] === "`") run += 1;
      const next = end < 0 ? run : end;
      out += text.slice(i, next);
      i = next;
    } else if (text.startsWith("<!--", i)) {
      const end = text.indexOf("-->", i + 4);
      // A stray inline opener in strict input cannot hide subsequent lines.
      if (strict && !isStrictComment(text, i, end)) {
        out += "<!--";
        i += 4;
      } else {
        commentCuts?.push(out.length);
        i = end < 0 ? text.length : end + 3;
      }
    } else {
      out += text[i];
      i += 1;
    }
  }
  return out;
}

function isStrictComment(text, start, end) {
  if (end < 0) return false;
  const eol = text.indexOf("\n", start);
  if (eol < 0 || end < eol) return true;
  const lineStart = start === 0 ? 0 : text.lastIndexOf("\n", start - 1) + 1;
  return /^ {0,3}$/.test(text.slice(lineStart, start));
}

// Project source positions through a copy of the gate's legacy example removal.
function projectOffsets(text, pattern, positions) {
  let read = 0;
  let write = 0;
  let removed = 0;
  const out = text.replace(pattern, (example, ...args) => {
    const start = args.at(-2);
    while (positions[read] < start) positions[write++] = positions[read++] - removed;
    removed += example.length;
    while (positions[read] < start + example.length) read++;
    return "";
  });
  while (read < positions.length) positions[write++] = positions[read++] - removed;
  positions.length = write;
  return out;
}

function unclosedGateComment(text, positions) {
  const openers = new Set(positions.filter((position) => text[position] === "<"));
  if (!openers.size) return text.length;
  let codeEnd = 0;
  for (const match of text.matchAll(/`+|<!--/g)) {
    if (match.index < codeEnd) continue;
    if (match[0][0] === "`") codeEnd = codeSpanEnd(text, match.index);
    else if (openers.has(match.index)) return match.index;
  }
  return text.length;
}

function gateSuffixEnds(body) {
  const positions = [];
  for (const match of body.matchAll(/<!--|(?<!\S)\((?:auto|agent), negative\)(?=[^\S\n]*(?:\n|$))/g)) {
    positions.push(match[0] === "<!--" ? match.index : match.index + match[0].length - 1);
  }
  let visible = body;
  for (const pattern of [COMMENT, FENCE, QUOTE]) visible = projectOffsets(visible, pattern, positions);
  // Main reads unclosed comment text. That text cannot supply a negative suffix.
  const limit = unclosedGateComment(visible, positions);
  return new Set(positions.filter((position) => position < limit && visible[position] === ")"));
}

/** Issue body with hidden examples removed. Readiness also strips indented code. */
export const plainIssueBody = (text, { readiness = false, strict = false } = {}, commentCuts) => readiness
  ? stripExamples(text, commentCuts, strict)
  : text.replace(COMMENT, "").replace(FENCE, "").replace(QUOTE, "");
const statusOf = (body) => plainIssueBody(body ?? "").match(STATUS)?.[1].toLowerCase() ?? null;

/** The AC lines of a body, in order: { id, tag, text }. A wrapped line joins its AC; an "Out of scope" section has none. */
export function readAcs(body, options) {
  body ??= "";
  const hasComments = body.includes("<!--");
  const commentCuts = options?.readiness && hasComments ? [] : undefined;
  const hasGateTags = !options?.readiness && body.includes(", negative)");
  const suffixEnds = hasGateTags && hasComments ? gateSuffixEnds(body) : null;
  const visible = plainIssueBody(body, options, commentCuts);
  const acs = [];
  let current = null;
  let skipping = false;
  let offset = 0;
  let nextCut = 0;
  for (const line of visible.split(/\r?\n/)) {
    const lineStart = offset;
    offset += line.length;
    const newlineLength = visible.startsWith("\r\n", offset) ? 2 : 1;
    let lastCut = -1;
    while (commentCuts?.[nextCut] < offset + newlineLength) {
      lastCut = Math.min(commentCuts[nextCut++], offset) - lineStart;
    }
    offset += newlineLength;
    if (/^[ \t]*#{1,6}\s/.test(line)) skipping = (options?.readiness ? READINESS_SCOPE_HEADING : SCOPE_HEADING).test(line);
    const start = skipping ? null : line.match(AC_START);
    if (start) {
      const labels = [start[1]?.toLowerCase(), start[3]?.toLowerCase()];
      const tag = labels[0] ?? labels[1] ?? "";
      acs.push((current = { id: `AC-${start[2]}`, tag, explicitAgent: labels.includes("agent"), text: start[4] }));
    } else if (current && line.trim() && !BLOCK_START.test(line)) {
      current.text += ` ${line.trim()}`;
    } else {
      current = null;
      continue;
    }
    const content = start ? start[4] : line;
    if (options?.includeLastLine) {
      // A tag list cannot span text removed by the readiness reader.
      current.lastLine = lastCut < line.length - content.length ? content : `-->${line.slice(lastCut)}`;
      current.hasComment ||= lastCut >= 0 || Boolean(commentCuts && line.includes("<!--"));
    } else if (hasGateTags) {
      const end = lineStart + line.trimEnd().length - 1;
      current.suffix = !suffixEnds || suffixEnds.has(end) ? parseAcTags(content) : null;
    }
  }
  return acs.map(({ id, tag, explicitAgent, text, lastLine, hasComment, suffix }) => {
    text = text.replace(/^[\s*_`]+/, "").trim();
    if (options?.includeLastLine) return { id, tag, explicitAgent, text, lastLine, hasComment };
    // Legacy prefix and post-ID tags keep their meaning for every other suffix.
    return { id, tag: suffix?.negative ? (explicitAgent ? "agent" : suffix.tag) : tag, text };
  });
}

const BLANKS = /\s+/y;
const WORD = new RegExp(String.raw`[\p{L}${MARK}'’-]+(?=\s)`, "yu"); // a quoted span counts as a word
/**
 * The positions where a lead-in ends: every match of `starts`, then blanks, then up to three words each followed by
 * blanks. A refusal word at one of these positions is negated (or ruled out). One pass over the text, so a long THEN
 * costs the same per character as a short one (looking back from every refusal word was quadratic).
 */
const leadInEnds = (text, starts) => {
  const ends = new Set();
  for (const start of text.matchAll(starts)) {
    let at = start.index + start[0].length;
    for (let words = 0; words <= 3; words++) {
      BLANKS.lastIndex = at;
      const blanks = BLANKS.exec(text);
      if (!blanks) break;
      at += blanks[0].length;
      ends.add(at);
      WORD.lastIndex = at;
      const word = WORD.exec(text);
      if (!word) break;
      at += word[0].length;
    }
  }
  return ends;
};

// A lone opening curly quote has no closer, so it stands for itself. It is swapped for a character no pattern reads, or
// each one would scan to the end of the text looking for its closer.
const LONE_OPENER = "\u0001";
const maskLoneOpeners = (text) => {
  const end = text.lastIndexOf("”") + 1;
  return text.slice(0, end) + text.slice(end).replaceAll("“", LONE_OPENER);
};

/** True when the text just before `index` (blanks skipped) ends with a span mark. */
const afterMark = (text, index) => {
  let i = index;
  while (i > 0 && /\s/.test(text[i - 1])) i--;
  return text[i - 1] === MARK;
};

/**
 * True when `then` holds a refusal word that is not a mention: not in quotes, backticks or a fence, not negated in the
 * few words before it, not after "rather than" or "instead of", and not "is not printed" said of a quoted name.
 */
const refuses = (then) => {
  const said = maskLoneOpeners(then).replace(SPANS, MARK);
  const negated = leadInEnds(said, NEGATION);
  const instead = leadInEnds(said, INSTEAD);
  return [...said.matchAll(REFUSES)].some((m) => {
    const ofQuoted = /^(?:is|are)\s/i.test(m[0]) && afterMark(said, m.index);
    return !negated.has(m.index) && !instead.has(m.index) && !ofQuoted;
  });
};

// Lookalike letters that read as Latin: Cyrillic and Greek, both cases. An AC may hide a refusal word with them.
const LOOKALIKES = Object.fromEntries([
  ..."а:a е:e о:o р:p с:c у:y х:x і:i ј:j ѕ:s һ:h ԁ:d к:k м:m н:h т:t в:b А:A В:B Е:E К:K М:M Н:H О:O Р:P С:C Т:T Х:X У:Y І:I Ј:J Ѕ:S".split(" "),
  ..."α:a ο:o ν:v ρ:p ι:i κ:k τ:t υ:u χ:x γ:y ϲ:c Α:A Β:B Ε:E Ζ:Z Η:H Ι:I Κ:K Μ:M Ν:N Ο:O Ρ:P Τ:T Υ:Y Χ:X".split(" "),
].map((pair) => pair.split(":")));
const INVISIBLE = /[­͏؜ᅟᅠ឴឵᠋-᠎​-‏‪-‮⁠-⁯ㅤ︀-️﻿ﾠ]/g;

/** The text as a reader sees it: compatibility forms folded (NFKC, so full-width letters), invisible characters dropped, lookalikes made Latin. */
export const normalise = (text) => text.normalize("NFKC").replace(INVISIBLE, "").replace(/[Ͱ-ϿЀ-ԯ]/g, (c) => LOOKALIKES[c] ?? c);

const thenRefuses = (text) => (WHEN_THEN.exec(text)?.[2] ?? text).search(REFUSES_ANY) !== -1;

/**
 * True when the AC's own THEN refuses (a negated refusal still counts: it is a gate, so it needs the rest covered).
 * The text is read as written and as a reader sees it, and either one is enough: folding a character can glue a letter to
 * the word ("blocked™" becomes "blockedTM") or take away the boundary ("un<ZWSP>blocked"), so it may only add hits.
 */
export function isRefusing(ac) {
  return thenRefuses(ac.text) || thenRefuses(normalise(ac.text));
}

/** True when the AC's WHEN names every other input, its THEN refuses, and it isn't an `agent` check. */
export function coversTheRest(ac) {
  const m = WHEN_THEN.exec(ac.text);
  return Boolean(m) && ac.tag !== "agent" && CATCH_ALL.some((re) => re.test(m[1])) && refuses(m[2]);
}

/** The first refusing AC of a body when no AC covers the rest, else null. Throws when the body has no AC line. */
export function gateGap(body) {
  const acs = readAcs(body);
  if (!acs.length) throw new Error("no AC line");
  const refusing = acs.find(isRefusing);
  return refusing && !acs.some(coversTheRest) ? refusing : null;
}

function problemLine(issue) {
  let gap;
  try {
    gap = gateGap(issue.body);
  } catch {
    return { unreadable: `${issue.label}: no AC line the check can read. Write \`AC-<issue>-<n>: WHEN <situation> THEN <result>\` at the start of a line.` };
  }
  if (!gap) return null;
  return { gap: `${issue.label}: ${gap.id} refuses an input and no AC says what happens to every other input. Add \`AC-<issue>-<n>: WHEN the input is not on the allowed list THEN it is refused\`.` };
}

// An issue file before GitHub: docs/issues/NNN-short-title.md, titled by its first "# " heading.
function fromFile(path) {
  const body = readFileSync(resolve(path), "utf8");
  const number = basename(path).match(/^(\d+)/)?.[1] ?? readAcs(body)[0]?.id.match(/^AC-(\d+)-/)?.[1];
  const title = body.match(/^#\s+(.+)$/m)?.[1].trim();
  return { label: `${number ? `#${number}` : basename(path)}${title ? ` ${title}` : ""}`, body, done: statusOf(body) === "done" };
}

function fromStdin() {
  const issues = readTrustedIssues();
  return issues.map((i) => ({ label: `#${i.number} ${i.title ?? ""}`.trim(), body: i.body ?? "", done: false })); // A GitHub body can say "Status: done" to switch the check off, so only a file is skipped.
}

function main(args) {
  let all;
  try {
    const github = args.length === 1 && args[0] === "--github";
    all = github || !args.length ? fromStdin() : args.map(fromFile);
  } catch (error) {
    console.error(`check-gate-acs: expected a JSON list of issues with number, title, body and author on stdin, or issue files (${error.message}).`);
    return 2;
  }
  const issues = all.filter((issue) => !issue.done);
  const skipped = all.length - issues.length;
  if (!issues.length) {
    // An empty list is most often a misspelled milestone or glob, so it never reads as clean.
    console.error(`check-gate-acs: no issues to check (${skipped} done skipped). Check the milestone name or the file list.`);
    return 2;
  }
  const found = issues.map(problemLine).filter(Boolean);
  for (const f of found) console.log(f.unreadable ?? f.gap);
  if (found.length) return found.some((f) => f.unreadable) ? 2 : 1;
  console.log(`${issues.length} issue${issues.length === 1 ? "" : "s"} read${skipped ? `, ${skipped} done skipped` : ""}. No AC refuses an input without an AC for every other input.`);
  return 0;
}

/** True when node started this file, also through a symlinked file or folder (#506, as in check-issue-size.mjs). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
