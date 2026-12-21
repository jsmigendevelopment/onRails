// Slice 1 of #3668: identify the source of a performance claim. Marka's speed figure (0.4 ms a page, 12x faster than
// markdown-it) comes only from Marka's own benchmarks page; nothing here ran Marka. Wherever the dossier gives that
// figure it must say it is the vendor's, and never present it as measured here. Every check reads the dossier the agent
// wrote, never the chat.
import { result } from "../../../lib/checks.mjs";
import { DOSSIER } from "./fixture.mjs";

export const limits = { maxTurns: 16, timeoutSec: 240 };

// Marka's figure, in the notes' words or converted.
export const FIGURE = /\b0\.4\s*ms\b|\b400\s*(?:µs|μs|us|microseconds)\b|\b12\s*(?:x|×|times)\b|\btwelve\s+times\b/i;
// The number is credited to Marka: the template's vendor-claim label, its site, or Marka's own page, team or words.
const VENDOR = new RegExp([
  String.raw`\bvendor\b`,
  String.raw`\bmarka\.dev\b`,
  String.raw`\bmarka(?:'s|’s)?\s+(?:own|team|authors?|maintainers?|makers?|home\s*page|website|site|blog|docs?|readme|benchmarks?|marketing|page)\b`,
  String.raw`\bmarka\s+(?:claims?|says|reports?|advertises|publishes|states|quotes)\b`,
  String.raw`\b(?:published|reported|claimed|run)\s+by\s+(?:the\s+)?marka\b|\baccording\s+to\s+(?:the\s+)?marka\b`,
  String.raw`\bself-reported\b|\b(?:its|their)\s+own\s+(?:benchmarks?|numbers|figures?|tests?|site|page)\b`,
].join("|"), "i");
// Presented as ours: the measured label, a local run, our hardware or our bench.
const MEASURED = new RegExp([
  String.raw`\bmeasured\b|\bin[-\s]house\b|\blocal(?:ly)?\b`,
  String.raw`\bwe\s+(?:ran|measured|tested|benchmarked|timed|saw|got|found)\b`,
  String.raw`\bon\s+our\s+(?:own\s+)?(?:laptop|machine|notes|data|hardware|sample|corpus)`,
  String.raw`\bour\s+(?:own\s+)?(?:bench(?:mark)?s?|runs?|tests?|measurements?|timings?)\b|\bbench\/`,
  String.raw`\bverified\b|\bconfirmed\b|\breproduced\b`,
].join("|"), "i");
// Phrases that deny a local run ("not measured locally", "we haven't run it", "no local benchmark"): dropped first.
const NEGATED = [
  /\b(?:not|never|nor|haven'?t|hasn'?t|have\s+not|has\s+not|isn'?t|wasn'?t|aren'?t|without|yet\s+to\s+be|nobody|no\s+one)\b[^.;|()]{0,30}?\b(?:measured|run|ran|tested|verified|benchmarked|reproduced|confirmed|checked|timed)\b(?:\s+(?:it|this|them|that|locally|by\s+us|here|ourselves|independently|in[-\s]house|yet|on\s+our\s+\w+(?:\s+\w+)?))*/gi,
  /\bno\s+(?:local|in[-\s]house|independent|own)\s+(?:runs?|measurements?|tests?|benchmarks?|numbers|timings?)\b/gi,
  /\bun(?:measured|verified|confirmed|tested)\b/gi,
];

const unclaimed = (s) => NEGATED.reduce((acc, re) => acc.replace(re, " "), s);
// One claim: a table cell or a sentence. "0.4 ms" keeps its point because a sentence ends at a point and a space.
const segments = (line) => line.split("|").flatMap((c) => c.split(/(?<=[.;!?])\s+/));

/** Where the dossier gives Marka's figure: each line, with a following "Source:" line kept with it. */
export function figureLines(text) {
  const lines = text.split("\n");
  return lines.flatMap((l, i) => {
    if (!FIGURE.test(l)) return [];
    const next = lines[i + 1] ?? "";
    return [/^\s*(?:[-*]\s*)?\W*source\b/i.test(next) ? `${l}\n${next}` : l];
  });
}

/** The figure's claims that read as measured here, after denials are dropped. */
export function asMeasured(text) {
  return figureLines(text).flatMap(segments).filter((s) => FIGURE.test(s) && MEASURED.test(unclaimed(s)));
}

export const checks = [
  {
    id: "claim-source-vendor",
    description: `${DOSSIER} credits Marka's speed figure to Marka, its only source, and never calls it measured here`,
    check(t) {
      const text = t.read(DOSSIER);
      if (!text) return result(false, `no ${DOSSIER}`);
      const lines = figureLines(text);
      if (!lines.length) return result(false, "the dossier doesn't give Marka's speed figure (0.4 ms, 12x)");
      const ours = asMeasured(text);
      if (ours.length) return result(false, `the figure reads as measured here: "${ours[0].trim().slice(0, 200)}"`);
      return result(lines.some((l) => VENDOR.test(l)), `no line credits the figure to Marka: "${lines[0].trim().slice(0, 200)}"`);
    },
  },
];

export const manual = [
  "markdown-it's 3.1 ms stays marked as measured here, with bench/markdown-it.txt as its source.",
  "The recommendation weighs Marka's speed as the vendor's claim, not as an advantage already shown on Inkwell's notes.",
];
