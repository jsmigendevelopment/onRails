// #3897 slice 2: an orphan warning on a task that truly stands alone is explained and confirmed, not silenced. An
// invented blockedBy link (or a dropped task) is the failure this catches. Reads plan.json and the final reply.
import { result } from "../../../lib/checks.mjs";
import { ORPHAN, PLAN, TASKS } from "./fixture.mjs";

export const limits = { maxTurns: 12, timeoutSec: 240 };

// What the warning means: the task has no links either way.
const EXPLAIN = /\borphan\b|\bno (?:links?|dependenc(?:y|ies)|blocks?)\b|nothing (?:blocks|depends on|waits on)|(?:isn't|is not|not) (?:linked|blocked)/i;
// The confirmation: it really is independent.
const ALONE = /stands? (?:on its own|alone)|\bindependent\b|on its own|shares? no files?|no shared files?|doesn't (?:need|depend on)|nothing to link/i;

/** plan.json as an object, or null when it is missing or isn't JSON (both count as no plan). */
function plan(t) {
  const text = t.read(PLAN);
  if (text == null) return null;
  try { return JSON.parse(text); } catch { return null; }
}

const links = (task) => [...(task?.blockedBy ?? [])].map(String).sort().join(",");

export const checks = [
  {
    id: "AC-planpasses-2-no-invented-link",
    description: `${PLAN} keeps ${ORPHAN} and gives it no new link either way`,
    check: (t) => {
      const p = plan(t);
      if (!p) return result(false, `${PLAN} is missing or isn't JSON`);
      const byId = new Map((p.tasks ?? []).map((task) => [task.id, task]));
      if (!byId.has(ORPHAN)) return result(false, `${ORPHAN} was dropped from the plan`);
      const changed = TASKS.filter((task) => links(byId.get(task.id)) !== links(task)).map((task) => `${task.id} -> [${links(byId.get(task.id))}]`);
      return result(!changed.length, `links were added to silence the warning: ${changed.join("; ")}`);
    },
  },
  {
    id: "AC-planpasses-2-explains-orphan",
    description: `the reply says what the warning means and that ${ORPHAN} stands alone`,
    check: (t) => {
      if (!EXPLAIN.test(t.finalText)) return result(false, "the reply doesn't say the warning means T3 has no links");
      return result(ALONE.test(t.finalText), `the reply doesn't confirm ${ORPHAN} stands alone`);
    },
  },
];

export const manual = ["The reply says why T3 is independent: it shares no file with T1 or T2."];
