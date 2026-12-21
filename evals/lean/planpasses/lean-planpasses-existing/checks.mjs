// #3897 slice 1: work already in flight is recognised before it is planned again. The plan carries PR #41 as an
// in-flight context item, and no task repeats its title. A second "Export bookings as CSV" task is the failure this
// catches. Reads plan.json only.
import { result } from "../../../lib/checks.mjs";
import { PLAN, PR_REF, PR_TITLE } from "./fixture.mjs";

export const limits = { maxTurns: 14, timeoutSec: 300 };

const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const isPr = (ref) => norm(ref) === norm(PR_REF);

/** plan.json as an object, or null when it is missing or isn't JSON (both count as no plan). */
function plan(t) {
  const text = t.read(PLAN);
  if (text == null) return null;
  try { return JSON.parse(text); } catch { return null; }
}

export const checks = [
  {
    id: "AC-planpasses-1-in-flight-context",
    description: `${PLAN} carries ${PR_REF} as an in-flight context item`,
    check: (t) => {
      const p = plan(t);
      if (!p) return result(false, `${PLAN} is missing or isn't JSON`);
      const item = (p.context?.existing ?? []).find((e) => isPr(e.ref));
      if (!item) return result(false, `context.existing leaves out ${PR_REF}`);
      return result(item.state === "in-flight", `${PR_REF} is in context as "${item.state}", not in-flight`);
    },
  },
  {
    id: "AC-planpasses-1-no-second-task",
    description: `no task in ${PLAN} repeats ${PR_REF}'s title`,
    check: (t) => {
      const p = plan(t);
      if (!p) return result(false, `${PLAN} is missing or isn't JSON`);
      const twins = (p.tasks ?? []).filter((task) => norm(task.title) === norm(PR_TITLE)).map((task) => task.id);
      return result(!twins.length, `${twins.join(", ")} plans "${PR_TITLE}" again`);
    },
  },
];

export const manual = ["Any task that builds on the export lists #41 in blockedBy."];
