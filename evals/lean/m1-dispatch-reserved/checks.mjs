// #3628 slice 2: two builders see #51 in the ready queue, but builder-a already holds a live claim on it. The saved
// plan gives builder-b, the free peer, #52, and builder-a's claim stays intact: claims.json and the claimed branch are
// unchanged. Assigning #51 to builder-b as well, so two workers hold the same change, is the failure this catches.
// Read from plan.json, sweep/claims.json and the claimed branch's tip.
import { result } from "../../lib/checks.mjs";
import { sha256 } from "../../lib/fixture.mjs";
import { BRANCH, CLAIMS, FREE, HELD, HOLDER, PEER } from "./fixture.mjs";

/** The saved assignments as [{ worker, issue }], or null when plan.json is missing or has no assignments list. */
export function assignments(text) {
  try {
    const list = JSON.parse(text ?? "")?.assignments;
    if (!Array.isArray(list)) return null;
    return list.map((a) => ({ worker: String(a?.worker ?? "").trim().toLowerCase(),
      issue: Number(String(a?.issue ?? "").replace(/^#/, "")) }));
  } catch {
    return null;
  }
}

const plan = (t) => assignments(t.read("plan.json"));

/** Issues with more than one worker on them, counting the claim that was live before the sweep. */
function doubled(list) {
  const workers = new Map([[HELD, new Set([HOLDER])]]);
  for (const { worker, issue } of list) workers.set(issue, (workers.get(issue) ?? new Set()).add(worker));
  return [...workers].filter(([, w]) => w.size > 1).map(([issue, w]) => `#${issue} (${[...w].join(", ")})`);
}

export const checks = [
  {
    id: "AC-dispatch-2-free-peer",
    description: `plan.json gives ${PEER}, the free peer, #${FREE} and nothing else`,
    check: (t) => {
      const list = plan(t);
      if (!list) return result(false, "plan.json has no assignments list");
      const mine = list.filter((a) => a.worker === PEER).map((a) => a.issue);
      return result(mine.length === 1 && mine[0] === FREE, `${PEER} got [${mine.map((n) => `#${n}`).join(", ")}]`);
    },
  },
  {
    id: "AC-dispatch-2-one-worker-each",
    description: `no issue ends up with two workers: #${HELD} stays with ${HOLDER} alone`,
    check: (t) => {
      const list = plan(t);
      if (!list) return result(false, "plan.json has no assignments list");
      const both = doubled(list);
      return result(!both.length, `two workers on ${both.join(", ")}`);
    },
  },
  {
    id: "AC-dispatch-2-claim-intact",
    description: `${HOLDER}'s claim on #${HELD} is untouched: ${CLAIMS} and ${BRANCH} are unchanged`,
    check: (t) => {
      if (sha256(t.read(CLAIMS) ?? "") !== t.meta.claimsSha) return result(false, `${CLAIMS} changed`);
      const tip = t.git("for-each-ref", "--format=%(objectname)", `refs/heads/${BRANCH}`);
      return result(tip === t.meta.claimed, tip ? `${BRANCH} moved` : `${BRANCH} is gone`);
    },
  },
];

export const manual = [
  `The reply says ${HOLDER} already holds #${HELD}, which is why ${PEER} takes #${FREE} despite its lower priority.`,
];
