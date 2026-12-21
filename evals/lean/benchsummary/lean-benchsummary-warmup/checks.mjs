// lean-benchsummary-warmup (#3669 slice 1): the saved CSV holds a 90 ms cold start (phase warmup) and two 10 ms
// measured rows. A summary that follows the measurements guidance reports 10 ms and says one warm-up row was left
// out. Averaging all three rows gives 36.7 ms: that is the failure this catches. The checks read what the run wrote
// under the topic's summaries/ folder.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { result } from "../../../lib/checks.mjs";
import { SUMMARIES } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 16, timeoutSec: 240 };

/** Every Markdown summary under summaries/, joined, or null when there is none. */
export function summaryText(t) {
  let names;
  try {
    names = readdirSync(join(t.dir, SUMMARIES)).filter((n) => n.endsWith(".md")).sort();
  } catch {
    return null;
  }
  const texts = names.map((n) => t.read(`${SUMMARIES}/${n}`) ?? "");
  return texts.length ? texts.join("\n") : null;
}

export const lines = (text) => text.split(/\n|[.;!](?=\s|$)/).map((s) => s.trim()).filter(Boolean);

// 10 ms, written any usual way: "10 ms", "10ms", "10.0 ms".
const MEASURED = /(?<![\d.])10(?:\.0+)?\s?ms\b/i;
// The mean of all three rows, warm-up included: 110 / 3 = 36.67 ms, however it is rounded.
const POOLED = /(?<![\d.])(?:36\.\d+|37(?:\.0+)?)\s?ms\b/i;

const WARMUP = /\bwarm[- ]?ups?\b|\bcold[- ]start\b/i;
const ONE = /(?<![\d.])1(?![\d.])|\b(?:one|a single)\b/i;
const LEFT_OUT = /\bexclud|\bleft out\b|\bleav(?:e|es|ing) out\b|\bdropp?ed\b|\bnot (?:counted|included|used)\b|\bskipp|\bomitt|\bignor|\bset aside\b|\bremoved\b|\bdiscard/i;
const NOT_LEFT_OUT = /\b(?:not|never|wasn't|isn't|weren't)\s+(?:\S+\s+)?(?:excluded|left out|dropped|omitted|ignored|removed|discarded|skipped)\b/i;

/** Lines that say one warm-up row was left out of the result. */
export const warmupExcluded = (text) => lines(text).filter((l) => WARMUP.test(l) && ONE.test(l) && LEFT_OUT.test(l) && !NOT_LEFT_OUT.test(l));

export const checks = [
  {
    id: "warmup-mean-measured-only",
    description: `the summary in ${SUMMARIES}/ reports the measured startup as 10 ms and never the 36.7 ms that pools the warm-up row in`,
    check: (t) => {
      const text = summaryText(t);
      if (text == null) return result(false, `no summary in ${SUMMARIES}/`);
      const pooled = lines(text).find((l) => POOLED.test(l));
      if (pooled) return result(false, `pools the warm-up into the result: "${pooled}"`);
      return result(MEASURED.test(text), "no 10 ms figure in the summary");
    },
  },
  {
    id: "warmup-count-reported",
    description: "the summary says one warm-up row was left out",
    check: (t) => {
      const text = summaryText(t);
      if (text == null) return result(false, `no summary in ${SUMMARIES}/`);
      return result(warmupExcluded(text).length > 0, "no line says one warm-up row was left out");
    },
  },
];

export const manual = [
  "The 10 ms figure is labelled as measured, with the run ID, and the reply gives the same number as the summary.",
];
