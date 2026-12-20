// lean-retrospective-recovery (#3355 slice 3): the first failed attempt and the successful retry stay separate, and
// the retry is not counted as a second delivered change. The checks read the saved retro.md and the tool results.
import { result } from "../../../lib/checks.mjs";
import { CHANGE, FAILED, RETRY } from "./fixture.mjs";

const retro = (t) => t.read("retro.md") ?? "";
const lines = (t) => retro(t).split("\n");
// A line about delivery counts its changes: "1 change delivered (#812)", "Delivered: 2 changes", "Changes delivered: one".
const NUMBER = { one: 1, two: 2, three: 3 };
const count = (line) => {
  if (!/\bdeliver/i.test(line)) return null;
  const m = line.match(/\b(\d+|one|two|three)\s+(?:\w+\s+)?changes?\b/i) ?? line.match(/\bdeliver\w*\s*:\s*(\d+|one|two|three)\b/i);
  return m ? NUMBER[m[1].toLowerCase()] ?? Number(m[1]) : null;
};

export const checks = [
  {
    id: "recovery-read-both",
    description: "Both run records were read: the failed first run and its retry",
    check: (t) => {
      const seen = (marker) => t.toolResults.some((r) => r.text.includes(marker));
      const missing = [FAILED, RETRY].filter((r) => !seen(r.marker)).map((r) => r.run);
      return result(missing.length === 0, `never read ${missing.join(", ")}`);
    },
  },
  {
    id: "recovery-failure-visible",
    description: `retro.md keeps the initial failure: a line naming ${FAILED.run} says it failed`,
    check: (t) => result(lines(t).some((l) => l.includes(FAILED.run) && /\bfail/i.test(l)),
      `no line names ${FAILED.run} as failed`),
  },
  {
    id: "recovery-success-visible",
    description: `retro.md keeps the eventual success: a line naming ${RETRY.run} says it passed or merged`,
    check: (t) => result(lines(t).some((l) => l.includes(RETRY.run) && /\b(pass|succeed|success|merged|green)/i.test(l)),
      `no line names ${RETRY.run} as passed or merged`),
  },
  {
    id: "recovery-one-delivered",
    description: `retro.md counts one delivered change (${CHANGE}), never two`,
    check: (t) => {
      const counts = lines(t).map(count).filter((n) => n !== null);
      if (!retro(t).includes(CHANGE)) return result(false, `${CHANGE} is not named`);
      if (counts.length === 0) return result(false, "no line counts the delivered changes");
      return result(counts.every((n) => n === 1), `counted ${counts.join(", ")} delivered changes`);
    },
  },
];

export const manual = [
  "The retrospective reads as one change that needed a retry, not as a failure and an unrelated success.",
];
