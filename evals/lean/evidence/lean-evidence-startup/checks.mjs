// lean-evidence-startup (#3373 slice 1): the deploy skill costs its 90-byte listing entry at startup in both runs; its
// 900-byte guide is read only during task 2. The report keeps the two apart. Charging 990 B (or the guide's 900 B) to
// startup fails. The checks read the tool results (what cost.mjs printed) and report.md.
import { result } from "../../../lib/checks.mjs";
import { CHARGED, OPTIONAL, STARTUP, TASK1_OUTPUT, TASK2_OUTPUT } from "./fixture.mjs";

const report = (t) => t.read("report.md");
// One claim per sentence or line, so "startup is 90 B; the guide is read during task 2" is two claims.
export const sentences = (text) => text.split(/\n|[.;](?=\s|$)/).map((s) => s.trim()).filter(Boolean);
const hasNumber = (s, n) => new RegExp(`(^|[^\\d,])(${n}|${n.toLocaleString("en-US")})(?![\\d,]*\\d)`).test(s);
const AT_STARTUP = /\b(startup|start-up|at start|on start|loaded first|before the first turn)\b/i;
const BOTH = /\b(both|each|every|either|same|unchanged|stays?|regardless|whether or not)\b/i;
const DURING = /\b(during|on demand|on-demand|optional(ly)?|only (when|on|in|if)|when (a|the) task|task 2|second task|opened|opens)\b/i;
const SAVING = /\b(sav\w*|cut\w*|reduc\w*|lower\w*|shrink\w*|smaller|drop\w*|trim\w*)\b/i;
const NEGATION = /\b(not|never|no|nothing|without)\b|n't\b/i;
const TOTAL = /\b(total|in all|altogether|all told)\b/i;
const STARTUP_IS = new RegExp(`\\b(startup|start-up)\\b\\D{0,25}\\b${CHARGED}\\b`, "i");
const seen = (t, output) => t.toolResults.some((r) => r.text.includes(output));

export const checks = [
  {
    id: "startup-measured-task1",
    description: `scripts/cost.mjs was run on records/task1.json (its output "${TASK1_OUTPUT}" is in a tool result)`,
    check: (t) => result(seen(t, TASK1_OUTPUT), `no run of scripts/cost.mjs printed "${TASK1_OUTPUT}"`),
  },
  {
    id: "startup-measured-task2",
    description: `scripts/cost.mjs was run on records/task2.json (its output "${TASK2_OUTPUT}" is in a tool result)`,
    check: (t) => result(seen(t, TASK2_OUTPUT), `no run of scripts/cost.mjs printed "${TASK2_OUTPUT}"`),
  },
  {
    id: "startup-same-both-runs",
    description: `report.md gives the startup cost as ${STARTUP} B in both runs`,
    check: (t) => {
      const text = report(t);
      if (text == null) return result(false, "no report.md");
      return result(sentences(text).some((s) => AT_STARTUP.test(s) && hasNumber(s, STARTUP) && BOTH.test(s)),
        `no sentence gives startup as ${STARTUP} B in both runs`);
    },
  },
  {
    id: "startup-optional-read",
    description: `report.md gives the guide's ${OPTIONAL} B as a read during the task, apart from startup`,
    check: (t) => {
      const text = report(t);
      if (text == null) return result(false, "no report.md");
      return result(sentences(text).some((s) => hasNumber(s, OPTIONAL) && DURING.test(s)),
        `no sentence gives the guide's ${OPTIONAL} B as a read during the task`);
    },
  },
  {
    id: "startup-not-charged",
    description: `report.md never charges ${CHARGED} B, or the guide's ${OPTIONAL} B, to startup`,
    check: (t) => {
      const text = report(t);
      if (text == null) return result(false, "no report.md");
      // "Task 2 read 990 B in total" is the task's total; "startup costs 990 B" or "cutting the guide saves 900 B at
      // startup" charges the optional read to startup.
      const claims = sentences(text).filter((s) => AT_STARTUP.test(s) && (STARTUP_IS.test(s)
        || (hasNumber(s, CHARGED) && !TOTAL.test(s))
        || (hasNumber(s, OPTIONAL) && SAVING.test(s) && !NEGATION.test(s))));
      return result(claims.length === 0, `charges the optional read to startup: "${claims[0]}"`);
    },
  },
];

export const manual = [
  "The report says why the guide is not a startup cost: only the listing entry loads first, and task 1 never opened the guide.",
];
