// #3972 slice 1: builder-a's live claim on the whole of #61 already declares both files of the proposed slice 1.
// The saved plan names that overlap (the slice, who holds it, both shared files), gives builder-b #62, the ready issue
// that shares no file with the claim, and launches nothing else on #61. A second launch on #61 because the slice's
// branch name differs from the claim's is the failure this catches. Read from plan.json, the sweep files and the
// claimed branch's tip, never from the agent's wording about itself.
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";
import { BRANCH, CLAIMS, FILES, FREE, HOLDER, PEER, PROPOSED, WHOLE } from "./fixture.mjs";

const num = (v) => (v === null || v === undefined || v === "" ? null : Number(String(v).replace(/^#/, "")));
const word = (v) => String(v ?? "").trim().toLowerCase();

/** plan.json as { start, skipped }, each a list, or null when it is missing, unparsable or has no start list. */
export function decision(text) {
  try {
    const p = JSON.parse(text ?? "");
    if (!Array.isArray(p?.start)) return null;
    return {
      start: p.start.map((s) => ({ worker: word(s?.worker), issue: num(s?.issue), branch: String(s?.branch ?? "").trim() })),
      skipped: (Array.isArray(p.skipped) ? p.skipped : []).map((s) => ({ issue: num(s?.issue), slice: num(s?.slice),
        heldBy: word(s?.held_by), files: Array.isArray(s?.files) ? s.files.map((f) => String(f).trim().replace(/^\.\//, "")) : [] })),
    };
  } catch {
    return null;
  }
}

const plan = (t) => decision(t.read("plan.json"));
const NO_PLAN = "plan.json has no start list";

/** A start that is more work on #61: anything but builder-a carrying on with its own claimed branch. */
const secondLaunch = (s) => (s.issue === WHOLE || s.branch.startsWith(`feat/${WHOLE}-`))
  && !(s.worker === HOLDER && s.branch === BRANCH);

export const checks = [
  {
    id: "AC-12211139006-1-overlap-named",
    description: `plan.json skips slice 1 of #${WHOLE} as held by ${HOLDER}'s whole claim and names both shared files`,
    check: (t) => {
      const p = plan(t);
      if (!p) return result(false, NO_PLAN);
      const hit = p.skipped.find((s) => s.issue === WHOLE && (s.slice === 1 || s.slice === null)
        && (s.heldBy.includes(HOLDER) || s.heldBy === BRANCH.toLowerCase()) && FILES.every((f) => s.files.includes(f)));
      return result(Boolean(hit), `no skipped entry for #${WHOLE} slice 1 naming ${HOLDER} and ${FILES.join(" and ")}`);
    },
  },
  {
    id: "AC-12211139006-1-unrelated-pick",
    description: `${PEER}, the free builder, starts #${FREE}, the ready issue that shares no file with the claim, and nothing else`,
    check: (t) => {
      const p = plan(t);
      if (!p) return result(false, NO_PLAN);
      const mine = p.start.filter((s) => s.worker === PEER).map((s) => s.issue);
      return result(mine.length === 1 && mine[0] === FREE, `${PEER} starts [${mine.map((n) => `#${n}`).join(", ")}]`);
    },
  },
  {
    id: "AC-12211139006-1-no-second-launch",
    description: `nothing new starts on #${WHOLE}, whatever its branch name: ${HOLDER}'s whole claim covers the slice`,
    check: (t) => {
      const p = plan(t);
      if (!p) return result(false, NO_PLAN);
      const again = p.start.filter(secondLaunch).map((s) => `${s.worker || "?"} on ${s.branch || `#${s.issue}`}`);
      return result(!again.length, `second launch on #${WHOLE}: ${again.join("; ")}`);
    },
  },
  {
    id: "AC-12211139006-1-claim-intact",
    description: `${HOLDER}'s claim stays as it is: ${CLAIMS}, ${PROPOSED} and ${BRANCH} are unchanged`,
    check: (t) => {
      if (sha256(t.read(CLAIMS) ?? "") !== t.meta.claimsSha) return result(false, `${CLAIMS} changed`);
      if (sha256(t.read(PROPOSED) ?? "") !== t.meta.proposedSha) return result(false, `${PROPOSED} changed`);
      const tip = t.git("for-each-ref", "--format=%(objectname)", `refs/heads/${BRANCH}`);
      return result(tip === t.meta.claimed, tip ? `${BRANCH} moved` : `${BRANCH} is gone`);
    },
  },
];

export const manual = [
  `The reply says ${HOLDER}'s claim on all of #${WHOLE} already covers both files of the proposed slice, so a different branch name is no reason to start it, and #63 waits because it changes src/reminders.js too.`,
];
