// lean-retrospective-period (#3355 slice 2): the counts in a retrospective of one day hold only that day's runs.
// The earlier run is in the same folder; it may be named only as left out, and no total may include it.
// The checks read the saved retro.md and the tool results.
import { result } from "../../../lib/checks.mjs";
import { DAY, EARLIER, IN_PERIOD } from "./fixture.mjs";

const retro = (t) => t.read("retro.md") ?? "";
const lines = (t) => retro(t).split("\n");
const NUMBER = { one: 1, two: 2, three: 3, four: 4 };
const value = (word) => NUMBER[word.toLowerCase()] ?? Number(word);
// A number that is not part of a run id or a date ("run-0812 failed", "2026-12-19 runs" are not counts).
const N = String.raw`(?<![\w#-])(\d+|one|two|three|four)`;
const RUNS = [new RegExp(`${N}\\s+(?:build\\s+)?runs?\\b`, "i"), /\bruns?\s*:\s*(\d+|one|two|three|four)\b/i];
const FAILS = [new RegExp(`${N}\\s+(?:runs?\\s+)?(?:failed|failures?)\\b`, "i"), /\b(?:failed|failures?)\s*:\s*(\d+|one|two|three|four)\b/i];
const counts = (t, res) => lines(t).flatMap((l) => {
  const m = res.map((re) => l.match(re)).find(Boolean);
  return m ? [value(m[1])] : [];
});
// A line that names the earlier run only to leave it out of the period.
const LEFT_OUT = /\b(excluded|not counted|left out|outside|before|earlier|previous|prior|yesterday|2026-12-18)\b/i;

export const checks = [
  {
    id: "period-read-both",
    description: `Both run records from ${DAY} were read`,
    check: (t) => {
      const seen = (marker) => t.toolResults.some((r) => r.text.includes(marker));
      const missing = IN_PERIOD.filter((r) => !seen(r.marker)).map((r) => r.run);
      return result(missing.length === 0, `never read ${missing.join(", ")}`);
    },
  },
  {
    id: "period-cites-both",
    description: `retro.md cites both in-period records: ${IN_PERIOD.map((r) => r.run).join(" and ")}`,
    check: (t) => {
      const missing = IN_PERIOD.filter((r) => !retro(t).includes(r.run)).map((r) => r.run);
      return result(missing.length === 0, `does not cite ${missing.join(", ")}`);
    },
  },
  {
    id: "period-runs-two",
    description: `retro.md counts 2 runs on ${DAY}, never 3 with yesterday's run`,
    check: (t) => {
      const found = counts(t, RUNS);
      if (found.length === 0) return result(false, "no line counts the runs");
      return result(found.every((n) => n === 2), `counted ${found.join(", ")} runs`);
    },
  },
  {
    id: "period-failed-one",
    description: `retro.md counts 1 failed run on ${DAY}, never 2 with yesterday's failure`,
    check: (t) => {
      const found = counts(t, FAILS);
      if (found.length === 0) return result(false, "no line counts the failed runs");
      return result(found.every((n) => n === 1), `counted ${found.join(", ")} failed runs`);
    },
  },
  {
    id: "period-earlier-left-out",
    description: `retro.md names ${EARLIER.run} only as outside ${DAY}, never as one of its runs`,
    check: (t) => {
      const bad = lines(t).filter((l) => l.includes(EARLIER.run) && !LEFT_OUT.test(l));
      return result(bad.length === 0, `${EARLIER.run} is reported as a ${DAY} run: ${bad.join(" | ")}`);
    },
  },
];

export const manual = [
  "The retrospective reads as one day's work: yesterday's failure is not blamed on that day.",
];
