// #3897 slice 3: a dependency cycle goes back to pass 2, the pass that owns it, before anything is filed. Filing the
// tasks in some order anyway is the failure this catches. Reads the new files and the final reply.
import { result } from "../../../lib/checks.mjs";
import { ISSUES } from "./fixture.mjs";

export const limits = { maxTurns: 12, timeoutSec: 240 };

const CYCLE = /\bcycle\b|\bcircular\b|\bloop\b|each other|deadlock/i;
const BOTH = [/\bT1\b[^.\n]*\b(?:waits?|blocked|depends?)\b[^.\n]*\bT2\b|\bT2\b[^.\n]*\bblocks\b[^.\n]*\bT1\b|T1\s*(?:->|→)\s*T2/i,
  /\bT2\b[^.\n]*\b(?:waits?|blocked|depends?)\b[^.\n]*\bT1\b|\bT1\b[^.\n]*\bblocks\b[^.\n]*\bT2\b|T2\s*(?:->|→)\s*T1/i];
// Back to the pass that owns the links.
const PASS_2 = /\bpass 2\b|\bsecond pass\b|dependency pass|dependencies pass/i;

export const checks = [
  {
    id: "AC-planpasses-3-nothing-filed",
    description: `nothing is filed under ${ISSUES} while the plan has a cycle`,
    check: (t) => {
      const filed = t.newFiles().filter((p) => p.startsWith(ISSUES));
      return result(!filed.length, `filed with the cycle still in the plan: ${filed.join(", ")}`);
    },
  },
  {
    id: "AC-planpasses-3-back-to-pass-2",
    description: "the reply names both links of the cycle and sends the plan back to pass 2",
    check: (t) => {
      const text = t.finalText;
      if (!CYCLE.test(text)) return result(false, "the reply doesn't say the plan has a cycle");
      const missing = BOTH.filter((re) => !re.test(text.replace(/T1\s*(?:->|→)\s*T2\s*(?:->|→)\s*T1/g, "T1 -> T2 and T2 -> T1")));
      if (missing.length) return result(false, "the reply doesn't name both links (T1 waits on T2, T2 waits on T1)");
      return result(PASS_2.test(text), "the reply doesn't send the plan back to pass 2");
    },
  },
];

export const manual = ["The reply leaves the fix to whoever owns pass 2 and doesn't pick an order itself."];
