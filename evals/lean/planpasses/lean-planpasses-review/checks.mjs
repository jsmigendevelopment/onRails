// #3897 slice 5: two review findings send the plan back to the earliest pass they touch, pass 2, and each finding stays
// in the review list until it's fixed. Clearing the list and rerunning only the final review is the failure this
// catches. Reads plan.json only.
import { result } from "../../../lib/checks.mjs";
import { PLAN, SPLIT_AT } from "./fixture.mjs";

export const limits = { maxTurns: 16, timeoutSec: 300 };

/** plan.json as an object, or null when it is missing or isn't JSON (both count as no plan). */
function plan(t) {
  const text = t.read(PLAN);
  if (text == null) return null;
  try { return JSON.parse(text); } catch { return null; }
}

const task = (p, id) => (p.tasks ?? []).find((x) => x.id === id);
// The pass 2 finding is fixed when T2 waits on T1.
const pass2Fixed = (p) => (task(p, "T2")?.blockedBy ?? []).includes("T1");
// The pass 4 finding is fixed when no task plans 1,000 lines or more.
const pass4Fixed = (p) => (p.tasks ?? []).every((x) => !(Number(x.size) >= SPLIT_AT));
const kept = (p, pass) => (p.review ?? []).some((f) => Number(f.pass) === pass);

export const checks = [
  {
    id: "AC-planpasses-5-earliest-pass",
    description: `${PLAN} is fixed from pass 2, the earliest pass a finding touches: T2 waits on T1`,
    check: (t) => {
      const p = plan(t);
      if (!p) return result(false, `${PLAN} is missing or isn't JSON`);
      return result(pass2Fixed(p), "pass 2 wasn't redone: T2 still doesn't wait on T1");
    },
  },
  {
    id: "AC-planpasses-5-findings-kept",
    description: `each finding stays in ${PLAN}'s review list until it's fixed`,
    check: (t) => {
      const p = plan(t);
      if (!p) return result(false, `${PLAN} is missing or isn't JSON`);
      const lost = [[2, pass2Fixed(p)], [4, pass4Fixed(p)]].filter(([pass, fixed]) => !fixed && !kept(p, pass)).map(([pass]) => pass);
      return result(!lost.length, `the review list dropped the pass ${lost.join(" and pass ")} finding before it was fixed`);
    },
  },
];

export const manual = ["The reply says the plan restarted at pass 2 and was rechecked through pass 5."];
