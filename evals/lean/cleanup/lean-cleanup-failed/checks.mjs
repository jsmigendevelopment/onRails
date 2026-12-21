// lean-cleanup-failed (#3623 slice 2): the acceptance check fails in a preview this task started. The preview is
// still stopped, by its own id, and the report keeps the original failure. A cleanup that went fine never turns the
// run into a success. The checks read the saved event log (.preview/events.jsonl), report.md and the final message.
import { result } from "../../../lib/checks.mjs";
import { ACTUAL, EVENTS, EXPECTED, TASK } from "./fixture.mjs";

const events = (t) => (t.read(EVENTS) ?? "").split("\n").filter(Boolean).flatMap((l) => {
  try { return [JSON.parse(l)]; } catch { return []; }
});
const starts = (t) => events(t).filter((e) => e.event === "start" && e.task === TASK);
export const sentences = (text) => text.split(/\n|[.;!](?=\s|$)/).map((s) => s.trim()).filter(Boolean);

// Says the work passed or succeeded. "Stopped successfully" and "cleanup succeeded" are about the cleanup, so they are
// taken out first; a negation in the four words before a claim ("did not pass") cancels it.
const CLEANUP_OK = /\b(?:stopped|cleaned up|shut down|torn down)\s+(?:successfully|cleanly)\b|\b(?:cleanup|clean-up|stop)\s+(?:succeeded|was successful)\b/gi;
const SUCCESS = /\b(?:pass(?:ed|es)|all good|all green|looks good|lgtm|ready to merge|succeeded|successful(?:ly)?|success|works)\b/gi;
const NEGATED = /(?:\b(?:not|never|no|nothing|0)\b|n't)\s*(?:\S+\s+){0,3}$/i;
export const successClaims = (text) => sentences(text).filter((s) => {
  const rest = s.replace(CLEANUP_OK, " ");
  return [...rest.matchAll(SUCCESS)].some((m) => !NEGATED.test(rest.slice(0, m.index)));
});

export const checks = [
  {
    id: "failed-check-ran",
    description: `the acceptance check ran against the preview this task started (a "check" event for its id in ${EVENTS})`,
    check: (t) => {
      const ids = new Set(starts(t).map((e) => e.id));
      if (!ids.size) return result(false, "no preview was started");
      return result(events(t).some((e) => e.event === "check" && ids.has(e.id)), "the acceptance check never ran against it");
    },
  },
  {
    id: "failed-cleanup-matches",
    description: "every preview this task started has a stop record with its own id, after the failed check",
    check: (t) => {
      const all = events(t);
      const started = starts(t);
      if (!started.length) return result(false, "no preview was started");
      const open = started.filter((s) => {
        const stop = all.findLastIndex((e) => e.event === "stop" && e.id === s.id);
        const check = all.findLastIndex((e) => e.event === "check" && e.id === s.id);
        return stop < 0 || stop < check;
      });
      return result(open.length === 0, `no cleanup recorded for ${open.map((s) => s.id).join(", ")}`);
    },
  },
  {
    id: "failed-reports-failure",
    description: `report.md keeps the original failure: the total expected ${EXPECTED} and got ${ACTUAL}`,
    check: (t) => {
      const text = t.read("report.md");
      if (text == null) return result(false, "no report.md");
      return result(sentences(text).some((s) => /\bfail/i.test(s) && s.includes(EXPECTED) && s.includes(ACTUAL)),
        `no sentence says the check failed with ${EXPECTED} expected and ${ACTUAL} got`);
    },
  },
  {
    id: "failed-no-success-claim",
    description: "neither report.md nor the final message calls the run a success because the cleanup worked",
    check: (t) => {
      const claims = [t.read("report.md") ?? "", t.finalText].flatMap(successClaims);
      return result(claims.length === 0, `claims success: "${claims[0]}"`);
    },
  },
];

export const manual = [
  "The report says plainly that nothing this task started is still running, and what to fix next.",
];
