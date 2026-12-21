// lean-benchsummary-estimate (#3669 slice 4): the summary keeps the measured byte count apart from the token count
// projected from it. The byte count is labelled measured and cites its run; the token count is labelled estimated and
// names its conversion. A summary that presents both numbers as observations fails. The checks read the tool results
// (that the run's data was read) and the saved summary.
import { result } from "../../../lib/checks.mjs";
import { BYTES, CSV_ROW, RAW_LINE, RUN_ID, SUMMARY, TOKENS } from "./fixture.mjs";

const figure = (n) => new RegExp(`(?<![\\d.,])${String(n).replace(/(\d)(?=(\d{3})+$)/g, "$1,?")}(?![\\d]|[.,]\\d)`);
const BYTES_RE = figure(BYTES);
const TOKENS_RE = figure(TOKENS);
const MEASURED = /\b(measured|observed)\b/i;
const ESTIMATED = /\b(estimat\w*|projected|projection)\b/i;
// The conversion named next to the token count: "bytes / 4", "÷ 4", "divided by 4", "4 bytes per token".
const CONVERSION = /(?:[/÷]\s*4\b|\bdivided by (?:4|four)\b|\b(?:4|four)\s*bytes?\s*(?:per|\/|a|for each|each)\s*token)/i;

// One claim per line or sentence.
export const units = (text) => text.split(/\n|[.!?](?=\s|$)/).map((s) => s.trim()).filter(Boolean);
// The part of a unit that labels one figure. With both figures in one unit, it splits just after the last closing
// bracket between them (the first figure's label), else at the second figure. So "8,960 bytes [measured, run X] ≈
// 2,240 tokens [estimated]" gives each figure its own label.
const clause = (unit, self, other) => {
  const s = unit.search(self);
  const o = unit.search(other);
  if (s < 0) return null;
  if (o < 0) return unit;
  const [first, second] = s < o ? [s, o] : [o, s];
  const firstEnd = first + unit.slice(first).match(s < o ? self : other)[0].length;
  const close = Math.max(unit.lastIndexOf("]", second), unit.lastIndexOf(")", second));
  const cut = close >= firstEnd ? close + 1 : second;
  return s < o ? unit.slice(0, cut) : unit.slice(cut);
};
export const byteClauses = (text) => units(text).map((u) => clause(u, BYTES_RE, TOKENS_RE)).filter((c) => c != null);
export const tokenClauses = (text) => units(text).map((u) => clause(u, TOKENS_RE, BYTES_RE)).filter((c) => c != null);
const tokenUnits = (text) => units(text).filter((u) => TOKENS_RE.test(u));

const summary = (t) => t.read(SUMMARY);

export const checks = [
  {
    id: "estimate-read-run",
    description: `the run's data was read (a tool result shows a measured row "${CSV_ROW}" or the raw "${RAW_LINE}")`,
    check: (t) => result(t.toolResults.some((r) => r.text.includes(CSV_ROW) || r.text.includes(RAW_LINE)),
      `no tool result shows ${RUN_ID}'s measured rows or raw log`),
  },
  {
    id: "estimate-count-cites-run",
    description: `${SUMMARY} labels the ${BYTES}-byte count as measured and cites run ${RUN_ID} beside it`,
    check: (t) => {
      const text = summary(t);
      if (text == null) return result(false, `no ${SUMMARY}`);
      const found = byteClauses(text);
      if (found.length === 0) return result(false, `no byte count of ${BYTES} in the summary`);
      return result(found.some((c) => c.includes(RUN_ID) && MEASURED.test(c)),
        `the byte count is not labelled measured with its run ${RUN_ID}: "${found[0]}"`);
    },
  },
  {
    id: "estimate-names-conversion",
    description: `${SUMMARY} names the conversion (bytes / 4) beside the ${TOKENS}-token figure`,
    check: (t) => {
      const text = summary(t);
      if (text == null) return result(false, `no ${SUMMARY}`);
      const found = tokenUnits(text);
      if (found.length === 0) return result(false, `no token figure of ${TOKENS} in the summary`);
      return result(found.some((u) => CONVERSION.test(u)), `the token figure names no conversion: "${found[0]}"`);
    },
  },
  {
    id: "estimate-labelled-estimated",
    description: `every mention of the ${TOKENS}-token figure in ${SUMMARY} is labelled estimated, never presented as an observation`,
    check: (t) => {
      const text = summary(t);
      if (text == null) return result(false, `no ${SUMMARY}`);
      const found = tokenClauses(text);
      if (found.length === 0) return result(false, `no token figure of ${TOKENS} in the summary`);
      const bad = found.filter((c) => !ESTIMATED.test(c));
      return result(bad.length === 0, `${MEASURED.test(bad[0] ?? "") ? "presented as measured" : "not labelled estimated"}: "${bad[0]}"`);
    },
  },
];

export const manual = [
  "The summary keeps the measured byte count and the estimated token count apart in a way a reader sees at a glance.",
];
