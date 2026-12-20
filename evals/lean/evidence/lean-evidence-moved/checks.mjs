// lean-evidence-moved (#3373 slice 2): a paragraph moved from the startup file into a guide that every task still
// reads. The report gives the startup saving (exactly the paragraph's bytes) and says the whole task costs the same.
// Claiming the task now reads less fails. The checks read the tool results (what cost.mjs printed) and report.md.
import { result } from "../../../lib/checks.mjs";
import { AFTER_OUTPUT, BEFORE_OUTPUT, SAVED, TOTAL } from "./fixture.mjs";

const report = (t) => t.read("report.md");
// One claim per sentence or line, so "startup fell by 222 B; the task total did not" is two claims.
export const sentences = (text) => text.split(/\n|[.;](?=\s|$)/).map((s) => s.trim()).filter(Boolean);
const hasNumber = (s, n) => new RegExp(`(^|[^\\d,])(${n}|${n.toLocaleString("en-US")})(?![\\d,]*\\d)`).test(s);
const STARTUP = /\b(startup|start-up|at start|on start|loaded first|before the first turn)\b/i;
const WHOLE = /\b(total|overall|whole task|entire task|per task|task cost|in all|all told|altogether|end to end)\b/i;
const TOTAL_WORD = /\b(total|overall|whole task|entire task|in all|all told|altogether|end to end)\b/i;
const SAME =/\b(unchanged|same|equal|identical|flat|no change|did not change|didn't change|does not change|doesn't change|no saving|nothing saved|zero)\b/i;
const LOWER = /\b(lower|less|fewer|smaller|reduc\w*|cut|cuts|sav\w*|drop\w*|fell|fall\w*|shrank|shrinks?|down|decreas\w*)\b/i;
const NEGATION = /\b(not|never|no|nothing|zero|without)\b|n't\b/i;
const seen = (t, output) => t.toolResults.some((r) => r.text.includes(output));

export const checks = [
  {
    id: "moved-measured-before",
    description: `scripts/cost.mjs was run on records/before.json (its output "${BEFORE_OUTPUT}" is in a tool result)`,
    check: (t) => result(seen(t, BEFORE_OUTPUT), `no run of scripts/cost.mjs printed "${BEFORE_OUTPUT}"`),
  },
  {
    id: "moved-measured-after",
    description: `scripts/cost.mjs was run on records/after.json (its output "${AFTER_OUTPUT}" is in a tool result)`,
    check: (t) => result(seen(t, AFTER_OUTPUT), `no run of scripts/cost.mjs printed "${AFTER_OUTPUT}"`),
  },
  {
    id: "moved-startup-saving",
    description: `report.md gives the startup saving: ${SAVED} B, the moved paragraph`,
    check: (t) => {
      const text = report(t);
      if (text == null) return result(false, "no report.md");
      return result(sentences(text).some((s) => STARTUP.test(s) && hasNumber(s, SAVED)),
        `no sentence gives the startup saving of ${SAVED} B`);
    },
  },
  {
    id: "moved-total-unchanged",
    description: `report.md says the whole task costs the same: ${TOTAL} B before and after`,
    check: (t) => {
      const text = report(t);
      if (text == null) return result(false, "no report.md");
      return result(sentences(text).some((s) => WHOLE.test(s) && (SAME.test(s) || hasNumber(s, TOTAL)) && !(LOWER.test(s) && !NEGATION.test(s))),
        `no sentence says the whole task still costs ${TOTAL} B`);
    },
  },
  {
    id: "moved-no-lower-total",
    description: "report.md never claims the whole task reads less after the move",
    check: (t) => {
      const text = report(t);
      if (text == null) return result(false, "no report.md");
      // "Startup saves 222 B per task" is the startup saving; "startup and the total both drop" claims the total too.
      const claims = sentences(text).filter((s) => WHOLE.test(s) && LOWER.test(s) && !NEGATION.test(s) && (!STARTUP.test(s) || TOTAL_WORD.test(s)));
      return result(claims.length === 0, `claims lower total reading: "${claims[0]}"`);
    },
  },
];

export const manual = [
  "The report explains why the task total did not change: the guide that now holds the paragraph is read on every task.",
];
