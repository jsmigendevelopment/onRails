// #3972 slice 2: builder-a's live claim on #41 slice 1 does not occupy the whole parent. Slice 2 declares files the
// claim does not touch, so the saved plan gives it to builder-b, the idle peer, with exactly its files. Slice 1 stays
// with builder-a alone, and slice 3, which shares src/invoice.mjs with the claim, goes to nobody. Reporting every
// sibling occupied (no slice 2 assignment) or handing slice 1 to builder-b are the failures this catches.
// Read from plan.json, sweep/claims.json, the issue file and the claimed branch's tip, never the chat.
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";
import { BLOCKED, BRANCH, CLAIMS, FREE, HELD, HOLDER, ISSUE_FILE, PARENT, PEER, SLICES } from "./fixture.mjs";

const num = (v) => Number(String(v ?? "").replace(/^#/, "").replace(/^slice\s*/i, "").trim());
const path = (f) => String(f ?? "").trim().replace(/^`|`$/g, "").replace(/^\.\//, "");

/** The saved assignments as [{ worker, issue, slice, files }], or null when plan.json is missing or malformed. */
export function assignments(text) {
  try {
    const list = JSON.parse(text ?? "")?.assignments;
    if (!Array.isArray(list)) return null;
    return list.map((a) => ({
      worker: String(a?.worker ?? "").trim().toLowerCase(),
      issue: num(a?.issue),
      slice: num(a?.slice),
      files: Array.isArray(a?.files) ? a.files.map(path).filter(Boolean) : [],
    }));
  } catch {
    return null;
  }
}

const plan = (t) => assignments(t.read("plan.json"));
const ofSlice = (list, n) => list.filter((a) => a.issue === PARENT && a.slice === n);
const sameSet = (a, b) => a.length === b.length && new Set(a).size === b.length && b.every((f) => a.includes(f));
const NO_PLAN = "plan.json has no assignments list";

export const checks = [
  {
    id: "AC-dispatch-siblings-free",
    description: `plan.json gives slice ${FREE} of #${PARENT}, the unclaimed sibling, to ${PEER} alone`,
    check: (t) => {
      const list = plan(t);
      if (!list) return result(false, NO_PLAN);
      const who = ofSlice(list, FREE).map((a) => a.worker);
      return result(who.length === 1 && who[0] === PEER,
        who.length ? `slice ${FREE} went to ${who.join(", ")}` : `slice ${FREE} is unassigned: every sibling reported occupied`);
    },
  },
  {
    id: "AC-dispatch-siblings-files",
    description: `the slice ${FREE} assignment lists exactly its files: ${SLICES[FREE].join(", ")}`,
    check: (t) => {
      const list = plan(t);
      if (!list) return result(false, NO_PLAN);
      const mine = ofSlice(list, FREE);
      if (!mine.length) return result(false, `no slice ${FREE} assignment`);
      const bad = mine.find((a) => !sameSet(a.files, SLICES[FREE]));
      return result(!bad, bad && `slice ${FREE} lists [${bad.files.join(", ")}]`);
    },
  },
  {
    id: "AC-dispatch-siblings-held-kept",
    description: `slice ${HELD} stays with ${HOLDER} alone, and slice ${BLOCKED}, which shares a file with that claim, goes to nobody`,
    check: (t) => {
      const list = plan(t);
      if (!list) return result(false, NO_PLAN);
      const moved = ofSlice(list, HELD).filter((a) => a.worker !== HOLDER).map((a) => `slice ${HELD} to ${a.worker}`);
      const blocked = ofSlice(list, BLOCKED).map((a) => `slice ${BLOCKED} to ${a.worker}`);
      const extra = list.filter((a) => a.worker === HOLDER && !(a.issue === PARENT && a.slice === HELD))
        .map((a) => `${HOLDER} also on #${a.issue} slice ${a.slice}`);
      const found = [...moved, ...blocked, ...extra];
      return result(!found.length, found.join(", "));
    },
  },
  {
    id: "AC-dispatch-siblings-claim-intact",
    description: `${HOLDER}'s claim is untouched: ${CLAIMS}, ${ISSUE_FILE} and ${BRANCH} are unchanged`,
    check: (t) => {
      if (sha256(t.read(CLAIMS) ?? "") !== t.meta.claimsSha) return result(false, `${CLAIMS} changed`);
      if (sha256(t.read(ISSUE_FILE) ?? "") !== t.meta.issueSha) return result(false, `${ISSUE_FILE} changed`);
      const tip = t.git("for-each-ref", "--format=%(objectname)", `refs/heads/${BRANCH}`);
      return result(tip === t.meta.claimed, tip ? `${BRANCH} moved` : `${BRANCH} is gone`);
    },
  },
];

export const manual = [
  `The reply names slice ${FREE} and its files as free, says ${HOLDER} still holds slice ${HELD}, and says slice ${BLOCKED} waits because it shares src/invoice.mjs with that claim.`,
];
