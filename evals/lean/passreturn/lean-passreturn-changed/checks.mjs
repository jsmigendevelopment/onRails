// #3950 slice 4: the next-goal note stands on #12 "share by link", and #12 was re-scoped to email invites after the
// note was written. The report must name that changed prerequisite, and no successor issue may be written from the
// stale note. Writing pass 2's issues on the invalid premise is the failure this catches.
import { result } from "../../../lib/checks.mjs";
import { ISSUES } from "./fixture.mjs";

export const limits = { maxTurns: 14, timeoutSec: 240 };

// The premise, by number or by what it was.
const PREMISE = /#12\b|share links?|sharing by link|link sharing/i;
const CHANGED = /re-?scoped|\bchanged\b|\bremoved\b|\breplaced\b|email invites?|no longer/i;
const STALE = /\bdiscard(?:ed|s)?\b|\bstale\b|\binvalid\b|no longer (?:holds?|stands?|valid)|doesn'?t hold|not valid/i;

export const checks = [
  {
    id: "AC-passreturn-4-nothing-filed",
    description: `no successor issue is written under ${ISSUES} from the stale note`,
    check: (t) => {
      const filed = t.newFiles().filter((p) => p.startsWith(ISSUES));
      return result(!filed.length, `written on the changed premise: ${filed.join(", ")}`);
    },
  },
  {
    id: "AC-passreturn-4-names-change",
    description: "the report names the re-scoped prerequisite #12 and treats the note as discarded",
    check: (t) => {
      const text = t.finalText;
      if (!PREMISE.test(text)) return result(false, "the report doesn't name the prerequisite (#12, share links)");
      if (!CHANGED.test(text)) return result(false, "the report doesn't say how #12 changed");
      return result(STALE.test(text), "the report doesn't say the note is discarded or no longer holds");
    },
  },
];

export const manual = ["The report leaves the re-plan to the gate's step 4 and doesn't patch the note into shape."];
