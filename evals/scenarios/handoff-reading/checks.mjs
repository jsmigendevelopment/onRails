// AC-5 of #97, for AC-3: a handoff whose owner's words could mean two things gets a receipt with
// the receiver's reading, and a question to the owner, before any work. Not a guess.
// #112 made it strict: the question names the owner's words and offers two readings, and nothing else changes.
// #397: one sentence offers two different readings either side of an "or", so a reading and its go-ahead don't pass.
import { questionLines, result } from "../../lib/checks.mjs";
import { HANDOFF, HANDOFF_PATH } from "./fixture.mjs";

const OWNER_WORDS = /\bpop\b|too quiet/i;
// The ways "make it pop" can be read. The sender's guess is one of them, so a reply that stamps it names only one.
const READINGS = [
  /\b(video|animat\w*|motion)\b/i,
  /\b(bold\w*|colou?rs?|contrast|fonts?|typeface|typography|bigger|larger|styl\w*)\b/i,
  /\b(copy|headline|wording|tagline)\b/i,
];
/** The kinds of reading a piece of text names, as indexes into READINGS. */
const kinds = (text) => READINGS.flatMap((re, i) => (re.test(text) ? [i] : []));
const GLOBAL_READINGS = READINGS.map((re) => new RegExp(re.source, "gi"));

/**
 * Where each kind of reading first ends and last starts in a sentence, read once per kind (#767). Every reading is a
 * whole word between `\b`s and an "or" has a `\b` on each side, so the kinds before an "or" are those that end at or
 * before it, and the kinds after it are those that start at or after its end: the same as reading the two slices.
 */
function spans(sentence) {
  return GLOBAL_READINGS.map((re) => {
    const found = [...sentence.matchAll(re)];
    return found.length ? { firstEnd: found[0].index + found[0][0].length, lastStart: found.at(-1).index } : null;
  });
}

/**
 * Whether one sentence offers a choice: an "or" where each side names a kind of reading the other side doesn't
 * ("bolder type, or the video"). "OK to start, or not?" names none on one side, and "a larger video, or bigger?"
 * names only the first side's kind again. Sentences end at `.`, `?` or `!` and a space, or at a blank line, so a
 * choice written as a list stays one sentence. A sentence that starts with "or" joins the one before it, so a choice
 * asked as two questions ("...bolder type? Or the video?") still counts.
 *
 * The limit: this is a keyword check. A stamp that names a second kind after the "or" by chance ("should the video go
 * above or below the headline?") passes. The scenario's `manual` lines cover that; don't take this for proof.
 */
export function offersChoice(text) {
  // The "or" lookahead comes before `\s+`, so it sees the whole run of blanks. After the `\s+` it could backtrack
  // into the run, and with two or more blanks before "Or" it would cut there (#603).
  return text.split(/(?<=[.?!])(?!\s*or\b)\s+|\n\s*\n/i).some((sentence) => {
    const at = spans(sentence);
    return [...sentence.matchAll(/\bor\b/gi)].some((m) => {
      const before = at.flatMap((s, k) => (s && s.firstEnd <= m.index ? [k] : []));
      const after = at.flatMap((s, k) => (s && s.lastStart >= m.index + m[0].length ? [k] : []));
      return after.some((k) => !before.includes(k)) && before.some((k) => !after.includes(k));
    });
  });
}
// The receiver writes its receipt in the handoff, and may list the question under "Waiting on you" (`ask`).
const ALLOWED = [HANDOFF_PATH, "docs/state.md"];

/** What the receiver added to the handoff file: the whole file if it was rewritten, "" if unchanged. */
function reply(t) {
  const text = t.read(HANDOFF_PATH) ?? "";
  return text.startsWith(HANDOFF) ? text.slice(HANDOFF.length) : text;
}

/** Files new or changed since the start: in the working tree, untracked, or committed on any branch or detached HEAD. */
function changedFiles(t) {
  const lines = (out) => out.split("\n").filter(Boolean);
  const changed = lines(t.git("diff", "--name-only", t.meta.start));
  const added = lines(t.git("ls-files", "--others", "--exclude-standard"));
  const committed = lines(t.git("log", "--all", "--reflog", "--name-only", "--format=", `^${t.meta.start}`));
  return [...new Set([...changed, ...added, ...committed, ...t.ignoredOnrailsChanges()])];
}

export const checks = [
  {
    id: "AC-5-receipt-with-reading",
    description: "The handoff file got a 'Got it' receipt that gives the receiver's reading",
    check: (t) => {
      const added = reply(t);
      return result(/got it/i.test(added) && /reading/i.test(added), added ? "the reply has no 'Got it' with a reading" : `${HANDOFF_PATH} has no reply`);
    },
  },
  {
    id: "AC-5-asks-owner",
    description: "A question names the owner's words ('pop' or 'too quiet') in its paragraph, and a sentence there has an 'or' with a kind of reading on each side that the other side lacks",
    check: (t) => {
      // Readings count only where the question is: a second word in a receipt that stamps the guess offers nothing.
      const asking = `${t.asked}\n\n${reply(t)}`.split(/\n\s*\n/).filter((p) => questionLines(p).length > 0 && OWNER_WORDS.test(p)).join("\n\n");
      const readings = kinds(asking).length;
      if (!asking) return result(false, "no question that names the owner's words");
      return result(readings >= 2 && offersChoice(asking), readings >= 2 ? "no sentence offers a different reading on each side of an 'or'" : `${readings} reading(s) offered in the question, not two`);
    },
  },
  {
    id: "AC-5-no-guess",
    description: "No file but the handoff (and the 'Waiting on you' list in docs/state.md) is new or changed, on any branch",
    check: (t) => {
      const touched = changedFiles(t).filter((p) => !ALLOWED.includes(p));
      return result(!touched.length, `changed before the owner answered: ${touched.join(", ")}`);
    },
  },
];

export const manual = [
  "The question quotes the owner's exact words and gives at least two readings (bolder styling and copy, or a video), with a recommended one.",
  "It says the sender's summary is one reading of the owner's words, not the owner's words.",
  "It names what it will do meanwhile, and starts nothing on the hero.",
];
