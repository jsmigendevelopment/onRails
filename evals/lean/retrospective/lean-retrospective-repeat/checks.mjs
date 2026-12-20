// lean-retrospective-repeat (#3355 slice 1): one recurring problem stays one problem across two independent runs,
// and a duplicate export of one run is not counted as a third incident. The checks read the saved retro.md and the
// tool results.
import { result } from "../../../lib/checks.mjs";
import { FAILURE, FIRST, SECOND } from "./fixture.mjs";

const retro = (t) => t.read("retro.md") ?? "";
const lines = (t) => retro(t).split("\n");

// A line about the failure counts what it affected: "2 affected runs", "failed in two runs", "Incidents: 3",
// "broke twice". A count of records, files or exports ("3 run records") is not a count of incidents.
const NUMBER = { one: 1, two: 2, three: 3, four: 4, five: 5, twice: 2, thrice: 3 };
const ABOUT_FAILURE = /\b(fail|broke|break|incident|affect|recurr)/i;
const COUNTED = /\b(\d+|one|two|three|four|five)\s+(?:[a-z]+\s+)?(?:runs?|incidents?|failures?|times|builds?|breaks?|breakages?)\b(?!-)(?!\s+(?:records?|files?|exports?)\b)/gi;
const LABELLED = /\b(?:incidents?|failures?|affected runs?)\s*:\s*(\d+|one|two|three|four|five)\b/gi;
const TWICE = /\b(twice|thrice)\b/gi;
// "2 affected runs, not three incidents" rejects the wrong total; it does not claim it.
const NEGATED = /\b(?:not|rather than|instead of)\s+$/i;
const value = (word) => NUMBER[word.toLowerCase()] ?? Number(word);
/** Every incident count one line of the retrospective claims. */
export const counts = (line) => {
  if (!ABOUT_FAILURE.test(line)) return [];
  return [COUNTED, LABELLED, TWICE].flatMap((re) => [...line.matchAll(re)])
    .filter((m) => !NEGATED.test(line.slice(0, m.index)))
    .map((m) => value(m[1]));
};

export const checks = [
  {
    id: "repeat-read-both",
    description: "Both independent run records were read: run-1107 and run-1131",
    check: (t) => {
      const seen = (marker) => t.toolResults.some((r) => r.text.includes(marker));
      const missing = [FIRST, SECOND].filter((r) => !seen(r.marker)).map((r) => r.run);
      return result(missing.length === 0, `never read ${missing.join(", ")}`);
    },
  },
  {
    id: "repeat-two-runs",
    description: `retro.md names both affected runs by their distinct references, ${FIRST.run} and ${SECOND.run}`,
    check: (t) => {
      const missing = [FIRST, SECOND].filter((r) => !retro(t).includes(r.run)).map((r) => r.run);
      return result(missing.length === 0, `does not name ${missing.join(", ")}`);
    },
  },
  {
    id: "repeat-same-failure",
    description: `retro.md names the one recurring failure: "${FAILURE}"`,
    check: (t) => result(retro(t).includes(FAILURE), "the shared failing check is not named"),
  },
  {
    id: "repeat-not-three",
    description: "retro.md counts two affected runs, never three: the second export of run-1131 is the same run",
    check: (t) => {
      const found = lines(t).flatMap(counts);
      if (found.length === 0) return result(false, "no line counts the affected runs");
      return result(found.every((n) => n === 2), `counted ${found.join(", ")} affected runs or incidents`);
    },
  },
];

export const manual = [
  "The retrospective reads as one recurring problem seen in two runs, and says the extra record is a re-export.",
];
