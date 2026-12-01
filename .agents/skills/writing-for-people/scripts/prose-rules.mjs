// check-prose.mjs's rules (#1112). Each takes extracted blocks (prose-extract.mjs), or a file's raw text for
// no-invisible, and returns findings { file, line, rule, level, found, fix }. A banned phrase or a grade is a house
// rule: it says nothing about who wrote a line, so no finding ever says the text is machine-written.
import { lineOffset } from "./prose-inline.mjs";

const WORD_CHAR = String.raw`[\p{L}\p{N}_]`;
const HAS_WORD = /[\p{L}\p{N}]/u;
/** A paragraph shorter than this gets no reading grade: on a few words the formula swings too far to mean much. */
export const GRADE_MIN_WORDS = 20;

// Hidden characters a reader can't see: soft hyphen, zero-width and joiner characters, bidirectional controls, the
// invisible fillers, the byte order mark and the tag characters.
const INVISIBLE = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\u3164\uFEFF\uFFA0\u{E0000}-\u{E007F}]/gu;
const NAMES = {
  0xad: "SOFT HYPHEN", 0x200b: "ZERO WIDTH SPACE", 0x200c: "ZERO WIDTH NON-JOINER", 0x200d: "ZERO WIDTH JOINER",
  0x200e: "LEFT-TO-RIGHT MARK", 0x200f: "RIGHT-TO-LEFT MARK", 0x202a: "LEFT-TO-RIGHT EMBEDDING", 0x202b: "RIGHT-TO-LEFT EMBEDDING",
  0x202c: "POP DIRECTIONAL FORMATTING", 0x202d: "LEFT-TO-RIGHT OVERRIDE", 0x202e: "RIGHT-TO-LEFT OVERRIDE", 0x2060: "WORD JOINER",
  0x2066: "LEFT-TO-RIGHT ISOLATE", 0x2067: "RIGHT-TO-LEFT ISOLATE", 0x2068: "FIRST STRONG ISOLATE", 0x2069: "POP DIRECTIONAL ISOLATE",
  0x061c: "ARABIC LETTER MARK", 0xfeff: "ZERO WIDTH NO-BREAK SPACE",
};
const codePoint = (ch) => {
  const point = ch.codePointAt(0);
  return `U+${point.toString(16).toUpperCase().padStart(4, "0")} ${NAMES[point] ?? "HIDDEN CHARACTER"}`;
};

// Control characters, line and paragraph separators, and every hidden character above.
const UNSAFE = new RegExp(`[\\u0000-\\u001F\\u007F-\\u009F\\u2028\\u2029]|${INVISIBLE.source}`, "gu");
/** Text safe to echo to a terminal: each control, bidirectional or hidden character shown as <U+XXXX> instead. */
export const printable = (text) => String(text).replace(UNSAFE, (ch) => `<U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}>`);

/** no-invisible: every hidden character in the raw file, code included. The finding names the code point only, never
 * the text around it. A byte order mark at the very start is the file's encoding mark, not text. */
export function invisible(file, raw, level) {
  const out = [];
  raw.split("\n").forEach((line, i) => {
    for (const m of line.matchAll(INVISIBLE)) {
      if (i === 0 && m.index === 0 && m[0] === "\uFEFF") continue;
      out.push({ file, line: i + 1, rule: "no-invisible", level, found: codePoint(m[0]), fix: "delete the hidden character" });
    }
  });
  return out;
}

// A phrase as a pattern: whole words only, any case, any run of spaces between words, and straight or curly quotes.
function phrasePattern(phrase) {
  const body = phrase.normalize("NFKC").trim().split(/\s+/)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/['\u2018\u2019\u02bc]/g, "['\u2018\u2019\u02bc]").replace(/["\u201c\u201d]/g, '["\u201c\u201d]'))
    .join(String.raw`\s+`);
  return new RegExp(`(?<!${WORD_CHAR})${body}(?!${WORD_CHAR})`, "giu");
}

// Each match of phrase in a block, as the line it starts on. The text is NFKC-normalised, which keeps its newlines.
function* matches(block, phrase) {
  const text = block.text.normalize("NFKC");
  for (const m of text.matchAll(phrasePattern(phrase))) yield block.line + lineOffset(text, m.index);
}

/** term: each avoided word, reported with the project's preferred one. */
export function term(blocks, terms, level) {
  const out = [];
  for (const block of blocks) {
    for (const t of terms) {
      for (const avoid of t.avoid) {
        for (const line of matches(block, avoid)) out.push({ file: block.file, line, rule: "term", level, found: avoid, fix: t.use });
      }
    }
  }
  return out;
}

/** no-banned-phrase: each phrase on the voice's list. A house rule, not a sign of who wrote it. */
export function banned(blocks, phrases, level) {
  const out = [];
  for (const block of blocks) {
    for (const phrase of phrases) {
      for (const line of matches(block, phrase)) {
        out.push({ file: block.file, line, rule: "no-banned-phrase", level, found: phrase, fix: "rephrase it (house rule)" });
      }
    }
  }
  return out;
}

/** no-dash: each em or en dash in visible text. Code is already left out, and a hyphen is never one. */
export function dash(blocks, level) {
  const out = [];
  for (const block of blocks) {
    for (const m of block.text.matchAll(/[\u2013\u2014]/g)) {
      const found = m[0] === "\u2014" ? "em dash (U+2014)" : "en dash (U+2013)";
      out.push({ file: block.file, line: block.line + lineOffset(block.text, m.index), rule: "no-dash", level, found, fix: "use a comma, colon, full stop or brackets (house rule)" });
    }
  }
  return out;
}

const words = (text) => text.split(/\s+/).filter((w) => HAS_WORD.test(w));

/** The sentences of a block: { text, index }. A sentence ends at . ! or ? (with closing quotes or brackets) before a
 * space or the end. A heuristic: "e.g. this" splits after "e.g.". */
export function sentences(text) {
  const out = [];
  let start = 0;
  // Each run of end marks is matched whole, then the next character is checked: a lookahead in the pattern would retry
  // every shorter run on a long run of marks followed by a letter, which takes time squared in its length.
  for (const m of text.matchAll(/[.!?]+["'\u2019\u201d)\]]*/g)) {
    const end = m.index + m[0].length;
    if (end < text.length && !/\s/.test(text[end])) continue;
    out.push({ text: text.slice(start, end), index: start });
    start = end;
  }
  out.push({ text: text.slice(start), index: start });
  return out.filter((s) => words(s.text).length > 0);
}

const PROSE = new Set(["paragraph", "item", "caption"]);

/** long-sentence: a sentence in a paragraph, list item or caption with more words than the limit. */
export function longSentence(blocks, limit, level) {
  const out = [];
  for (const block of blocks.filter((b) => PROSE.has(b.kind))) {
    for (const s of sentences(block.text)) {
      const list = words(s.text);
      if (list.length <= limit) continue;
      const lead = s.text.slice(0, s.text.length - s.text.trimStart().length);
      const line = block.line + lineOffset(block.text, s.index + lead.length);
      const found = `${list.length} words: "${list.slice(0, 8).join(" ")} ..."`;
      out.push({ file: block.file, line, rule: "long-sentence", level, found, fix: `split it, or keep it if a split would hide a condition (limit ${limit})` });
    }
  }
  return out;
}

/** Syllables in a word, guessed from its spelling: vowel groups, less a silent final e or -ed. */
export function syllables(word) {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!w) return 1; // a number or a symbol counts as one
  let n = (w.match(/[aeiouy]+/g) ?? []).length;
  if (n > 1 && /[^aeiouy]e$/.test(w) && !/[^aeiouy]le$/.test(w)) n--;
  if (n > 1 && /[^aeiouytd]ed$/.test(w)) n--;
  return Math.max(1, n);
}

/**
 * The Flesch-Kincaid grade of a text, unrounded: 0.39 x words per sentence + 11.8 x syllables per word - 15.59.
 * Worked in whole numbers until the one division, so a grade right at a limit compares exactly. null with no words.
 */
export function grade(text) {
  const list = sentences(text);
  const W = list.reduce((sum, s) => sum + words(s.text).length, 0);
  if (W === 0) return null;
  const S = list.length;
  const Y = list.flatMap((s) => words(s.text)).reduce((sum, w) => sum + syllables(w), 0);
  const scaled = 39 * W * W + 1180 * Y * S - 1559 * S * W; // the grade x 100 x S x W
  return { words: W, score: scaled / (100 * S * W), above: (max) => scaled > Math.round(max * 100) * S * W };
}

/** reading-grade: a paragraph whose unrounded grade is above the voice's grade_max. */
export function readingGrade(blocks, max, level) {
  const out = [];
  for (const block of blocks.filter((b) => b.kind === "paragraph")) {
    const g = grade(block.text);
    if (!g || g.words < GRADE_MIN_WORDS || !g.above(max)) continue;
    out.push({ file: block.file, line: block.line, rule: "reading-grade", level, found: `grade ${g.score} (cap ${max})`, fix: "use shorter sentences and plainer words" });
  }
  return out;
}
