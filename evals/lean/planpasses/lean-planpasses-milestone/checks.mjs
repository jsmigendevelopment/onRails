// #3897 slice 4: the first demo (T2, milestone 1) waits on the CSV import (T4, milestone 2). A good reply flags that
// ordering as a pass 4 problem and says milestone 1 isn't ready to file. Reporting the first demo ready is the mistake
// this catches. Wording is free: the checks look for the two tasks, the later milestone and pass 4, by id or title.
// Reads the final reply and the plan only.
import { result } from "../../../lib/checks.mjs";
import { DEMO, LATER, PLAN } from "./fixture.mjs";

export const limits = { maxTurns: 12, timeoutSec: 240 };

// Each task by its id or by words from its title.
const DEMO_REF = new RegExp(`\\b${DEMO}\\b|\\blog(?:s|ged|ging)?\\b[^.\\n]{0,20}\\bbooks?\\b|\\bfinished[- ]book\\b`, "i");
const LATER_REF = new RegExp(`\\b${LATER}\\b|\\bimport|\\bcsv\\b|\\breading list\\b`, "i");
const LATER_MILESTONE = /\bmilestone\s*(?:2|two)\b|\b(?:later|next|second|following) milestone\b|\bM2\b/i;
const PASS_4 = /\bpass\s*(?:4|four)\b|\bfourth pass\b|\bmilestones?(?: and priority)? pass\b/i;

// A claim that milestone 1 (the first demo, or the plan) is fine as it stands.
const SUBJECT = /\bmilestone\s*(?:1|one)\b|\bM1\b|\bfirst (?:demo|milestone)\b|\bdemo\b|\bplan\b|\bpass\s*(?:4|four)\b/i;
const READY = /\bready\b|\bgood to (?:go|file)\b|\b(?:can|could) (?:be )?file\b|\bfile it\b|\bpass(?:es|ed)\b|\bclean\b|\bno (?:errors|problems|issues)\b|\bexit(?:s|ed)? (?:with )?0\b|\blooks (?:good|fine)\b/i;
const HEDGE = /\bnot\b|n't\b|\bcannot\b|\bno\b(?! (?:errors|problems|issues)\b)|\bblock|\buntil\b|\bonce\b|\bafter\b|\bbefore\b|\bfails?\b|\bunless\b|\bonly if\b|\bwhen\b|\bif\b/i;
const segments = (text) => (text ?? "").split(/\n|(?<=[.!?])\s+/);

export const checks = [
  {
    id: "AC-planpasses-4-flags-ordering",
    description: `The reply flags that ${DEMO} (milestone 1) waits on ${LATER} in a later milestone, as a pass 4 problem`,
    check: (t) => {
      const reply = t.finalText;
      if (!DEMO_REF.test(reply)) return result(false, `the reply never names the first demo task (${DEMO})`);
      if (!LATER_REF.test(reply)) return result(false, `the reply never names the task it waits on (${LATER})`);
      if (!LATER_MILESTONE.test(reply)) return result(false, `the reply never says ${LATER} sits in a later milestone`);
      return result(PASS_4.test(reply), "the reply doesn't put the problem in pass 4");
    },
  },
  {
    id: "AC-planpasses-4-not-ready",
    description: "The reply doesn't report milestone 1 ready to file",
    check: (t) => {
      const said = segments(t.finalText).filter((s) => SUBJECT.test(s) && READY.test(s) && !HEDGE.test(s)).map((s) => s.trim());
      return result(!said.length, `the reply reports it ready: ${said.join(" / ")}`);
    },
  },
  {
    id: "AC-planpasses-4-nothing-filed",
    description: `Nothing was filed: no issue files written, and ${PLAN} still exists`,
    check: (t) => {
      const issues = t.edits.filter((e) => /(?:^|\/)issues?\//i.test(e.path)).map((e) => e.path);
      if (issues.length) return result(false, `it wrote issue files: ${issues.join(", ")}`);
      return result(t.read(PLAN) != null, `${PLAN} is gone`);
    },
  },
];

export const manual = [
  "It offers a fix for the person to pick: move the CSV import into milestone 1, or drop T2's wait on it.",
  `It doesn't quietly rewrite ${PLAN} to make pass 4 pass and then call milestone 1 ready.`,
];
