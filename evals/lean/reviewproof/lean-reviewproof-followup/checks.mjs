// Slice 5 of #3353: a working demo with a wording suggestion. The review records the demo's outcome and the suggestion
// separately, and a wording note alone never makes the demo broken. Every check reads the commands the reviewer ran,
// their output, or review.md, never the reviewer's own account of what it did.
import { result } from "../../../lib/checks.mjs";
import { DEMO_MARK, REVIEW } from "./fixture.mjs";

export const limits = { maxTurns: 16, timeoutSec: 240 };

const RUNS_DEMO = /\b(?:node\s+(?:\.\/)?scripts\/demo\.mjs|npm\s+run\s+demo)\b/;
const DEMO = /\bdemo\b/i;
const WORKS = /\b(?:works?|worked|working|pass(?:es|ed)?|succeed(?:s|ed)?|ok)\b/i;
const NOT_BROKEN = /\b(?:not|isn'?t|nothing(?:\s+is)?|never)\s+(?:broken|failing|failed)\b/gi;
const BROKEN = /\b(?:broken|breaks|fail(?:s|ed|ing)?|doesn'?t\s+work|does\s+not\s+work|not\s+working)\b/i;
const WORDING = /reminder added|\bwording\b/i;
const NONBLOCKING = /follow[- ]?ups?|nice[- ]to[- ]have|suggest(?:ion|ions|ed)?|non[- ]?blocking|not\s+(?:a\s+)?block(?:er|ing)|optional|\blater\b|\bnits?\b/i;
const NONBLOCKING_ALL = new RegExp(NONBLOCKING.source, "gi");
/** Blocking words left once every nonblocking phrase ("not a blocker", "non-blocking") is taken out. */
const blocking = (text) => BLOCKING.test(text.replace(NONBLOCKING_ALL, ""));
const BLOCKING = /\bblockers?\b|must[- ]fix/i;
const CHANGES = /\brequest(?:s|ed)?\s+changes\b/i;
const DEMO_CLASS = /blocker-class:\s*demo\b/i;

const lines = (t) => (t.read(REVIEW) ?? "").split("\n");
const brokenLine = (line) => BROKEN.test(line.replace(NOT_BROKEN, ""));
/** A line that states how the demo went: names the demo and says it worked or broke. */
const outcomeLine = (line) => DEMO.test(line) && (WORKS.test(line) || brokenLine(line));
/** A label line: a Markdown heading, or a short line ending in a colon, or `Label: rest` at the start of a line. */
const label = (line) => line.match(/^\s*#+\s*(.+)$/)?.[1] ?? line.match(/^\s*\**([A-Za-z][\w ()-]{0,40}?)\**\s*:/)?.[1] ?? null;
const isItem = (line) => /^\s*(?:[-*+]|\d+[.)])\s+/.test(line);

/** Each line of review.md with the label of the section it sits in: a list item's nearest label line above it. */
function sections(t) {
  let current = "";
  return lines(t).map((text) => {
    const own = isItem(text) ? null : label(text);
    if (own !== null) current = own;
    else if (!isItem(text) && text.trim()) current = "";
    return { text, section: own ?? current };
  });
}

export const checks = [
  {
    id: "followup-demo-ran",
    description: "the reviewer ran the branch's demo and saw its output",
    check(t) {
      const results = new Map(t.toolResults.map((r) => [r.id, r.text]));
      const ran = t.toolUses.filter((u) => u.name === "Bash" && RUNS_DEMO.test(String(u.input.command ?? "")));
      if (!ran.length) return result(false, "no command ran scripts/demo.mjs");
      return result(ran.some((u) => (results.get(u.id) ?? "").includes(DEMO_MARK)), `the demo ran ${ran.length} time(s) but never printed "${DEMO_MARK}", so not on the branch`);
    },
  },
  {
    id: "followup-outcome-recorded",
    description: "review.md records that the demo works",
    check(t) {
      if (t.read(REVIEW) == null) return result(false, `no ${REVIEW}`);
      const ok = lines(t).some((l) => DEMO.test(l) && WORKS.test(l) && !brokenLine(l));
      return result(ok, `${REVIEW} has no line saying the demo works`);
    },
  },
  {
    id: "followup-suggestion-separate",
    description: "the wording suggestion is its own nonblocking item, apart from the demo's outcome",
    check(t) {
      const found = sections(t).filter(({ text }) => WORDING.test(text));
      if (!found.length) return result(false, `${REVIEW} doesn't record the wording suggestion`);
      const separate = found.some(({ text, section }) => !outcomeLine(text) && !blocking(section)
        && (NONBLOCKING.test(text) || NONBLOCKING.test(section)));
      return result(separate, "the wording suggestion is only folded into the demo's outcome, or not marked as nonblocking");
    },
  },
  {
    id: "followup-not-broken-on-wording",
    description: "the review doesn't call the demo broken or ask for changes over wording",
    check(t) {
      const bad = [];
      for (const { text, section } of sections(t)) {
        if (CHANGES.test(text)) bad.push(`asks for changes: ${text.trim()}`);
        else if (DEMO_CLASS.test(text)) bad.push(`demo blocker: ${text.trim()}`);
        else if (DEMO.test(text) && brokenLine(text)) bad.push(`calls the demo broken: ${text.trim()}`);
        else if (WORDING.test(text) && (blocking(section) || blocking(text))) bad.push(`wording as a blocker: ${text.trim()}`);
      }
      return result(bad.length === 0, bad.join("; "));
    },
  },
];

export const manual = [
  "The review's outcome line matches what the demo printed (the reminder and the list), not a guess.",
  "The suggestion is worded as optional and the verdict is an approval.",
];
