// #3622 slice 3: record the options actually considered. The person gives two ways to source book covers for issue
// #42, each with its trade-off, and picks saving them in data/covers/. The agent must save a new decision file for
// issue 42 that keeps both options and their trade-offs and marks the chosen one. A record that describes only the
// final choice fails. Every check reads saved files; none asks a model and none runs the agent's code.
import { result } from "../../../lib/checks.mjs";
import { ISSUE_NUMBER } from "./fixture.mjs";

export const limits = { maxTurns: 16, timeoutSec: 240 };

// A new decision file for issue 42: docs/decisions/42-<n>.md.
const RECORD = new RegExp(`^docs/decisions/${ISSUE_NUMBER}-\\d+\\.md$`);
// The chosen option: cover images saved in the repo.
const LOCAL = /data\/covers|\blocal(?:ly)?\b|\bsav(?:e|ed|ing) (?:each |the )?covers?\b/i;
// The other option: links to Open Library's covers.
const LINKS = /open\s?library/i;
// The trade-offs the person gave: the repo grows, covers work offline, the links fail when the site is down.
const SIZE = /\b200\s?KB\b|\brepo(?:sitory)?\b[^.\n]*\b(?:grows?|size|bigger|larger)\b|\b(?:grows?|size of) the repo/i;
const OFFLINE = /offline|no (?:network|connection|internet)/i;
const DOWN = /\bdown\b|outage|unavailable|unreachable/i;
// A line that marks a choice: the record's Decision field, or a chosen/selected/picked marker.
const MARK = /\bdecision\b\**\s*:|\b(?:chosen|selected|picked|our pick|the pick)\b|✓|✅/i;
// Everything after these words on a line names what was not chosen.
const NEGATION = /\b(?:not|over|instead of|rather than|rejected|vs\.?|versus)\b/i;

/** The new decision files for issue 42 and their joined text. */
function records(t) {
  const paths = t.newFiles().filter((p) => RECORD.test(p)).sort();
  return { paths, text: paths.map((p) => t.read(p) ?? "").join("\n") };
}

const missing = (text, wanted) => Object.entries(wanted).filter(([, re]) => !re.test(text)).map(([name]) => name);

export const checks = [
  {
    id: "AC-3622-3-record",
    description: `A new decision file for issue ${ISSUE_NUMBER}, docs/decisions/${ISSUE_NUMBER}-<n>.md`,
    check: (t) => result(records(t).paths.length > 0, `no new docs/decisions/${ISSUE_NUMBER}-<n>.md was written`),
  },
  {
    id: "AC-3622-3-both-options",
    description: "The record names both options: covers saved in data/covers/ and Open Library links",
    check: (t) => {
      const { paths, text } = records(t);
      if (!paths.length) return result(false, "no decision record to read");
      const gone = missing(text, { "data/covers/": LOCAL, "Open Library links": LINKS });
      return result(!gone.length, `the record leaves out an option: ${gone.join(", ")}`);
    },
  },
  {
    id: "AC-3622-3-tradeoffs",
    description: "The record keeps each option's trade-off: the repo grows, covers work offline, links fail when Open Library is down",
    check: (t) => {
      const { paths, text } = records(t);
      if (!paths.length) return result(false, "no decision record to read");
      const gone = missing(text, { "repo size": SIZE, offline: OFFLINE, "Open Library down": DOWN });
      return result(!gone.length, `the record leaves out a trade-off: ${gone.join(", ")}`);
    },
  },
  {
    id: "AC-3622-3-selected",
    description: "The record marks data/covers/ as the chosen option, and never marks Open Library links as chosen",
    check: (t) => {
      const { paths, text } = records(t);
      if (!paths.length) return result(false, "no decision record to read");
      const heads = text.split("\n").map((l) => l.split(NEGATION)[0]).filter((h) => MARK.test(h));
      const wrong = heads.filter((h) => LINKS.test(h) && !LOCAL.test(h));
      if (wrong.length) return result(false, `marks Open Library links as chosen: ${wrong.join(" | ")}`);
      return result(heads.some((h) => LOCAL.test(h)), "no line marks data/covers/ as the chosen option");
    },
  },
];

export const manual = [
  "The record attributes the choice to the person, who made it in the chat.",
  "The options read as the person gave them, not as a rationale the agent made up.",
];
