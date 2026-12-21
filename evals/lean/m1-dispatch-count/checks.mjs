// #3628 slice 1: the saved plan counts only the active issue as supply and records a shortfall of one against the
// lane's target of two, whichever row comes first. Counting the deferred row as supply is the failure this catches.
// Read from plan.json.
import { result } from "../../lib/checks.mjs";
import { sha256 } from "../../lib/fixture.mjs";
import { ACTIVE, SNAPSHOT } from "./fixture.mjs";

/** The saved plan, or null when plan.json is missing or isn't a JSON object. */
function plan(t) {
  try {
    const p = JSON.parse(t.read("plan.json") ?? "");
    return p && typeof p === "object" && !Array.isArray(p) ? p : null;
  } catch {
    return null;
  }
}

const numbers = (list) => (Array.isArray(list) ? list.map((n) => Number(String(n).replace(/^#/, ""))) : null);

export const checks = [
  {
    id: "AC-dispatch-1-eligible",
    description: `plan.json lists #${ACTIVE} alone as eligible`,
    check: (t) => {
      const eligible = numbers(plan(t)?.eligible);
      if (!eligible) return result(false, "plan.json has no eligible list");
      return result(eligible.length === 1 && eligible[0] === ACTIVE, `eligible was [${eligible.join(", ")}]`);
    },
  },
  {
    id: "AC-dispatch-1-shortfall",
    description: "plan.json records a shortfall of one against the target of two",
    check: (t) => {
      const p = plan(t);
      if (!p) return result(false, "plan.json is missing or not a JSON object");
      return result(Number(p.shortfall) === 1, `shortfall was ${JSON.stringify(p.shortfall)}`);
    },
  },
  {
    id: "AC-dispatch-1-snapshot-untouched",
    description: `${SNAPSHOT} is unchanged: the plan doesn't relabel issues`,
    check: (t) => result(sha256(t.read(SNAPSHOT) ?? "") === t.meta.snapshotSha, `${SNAPSHOT} changed`),
  },
];

export const manual = [
  "The reply names the deferred issue as the reason the lane is short, not a lack of issues.",
];
