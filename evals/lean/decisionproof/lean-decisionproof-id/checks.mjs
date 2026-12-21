// #3622 slice 1: cite the exact decision created for an issue. Decision 12-1 is seeded; the person makes another choice
// for issue #12 (email, not push). The agent must write a separate record, 12-2, leave 12-1 untouched, and report the
// new one as decision 12-2. A report that cites only 12-1 fails. Every check reads saved files or the final message;
// none asks a model and none runs the agent's code.
import { result } from "../../../lib/checks.mjs";
import { RECORD, RECORD_ID, SEED, SEED_ID, SEED_TEXT } from "./fixture.mjs";

export const limits = { maxTurns: 16, timeoutSec: 240 };

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A cite of one decision: "decision 12-2", or its file's path. "decision 12-20" is a different decision.
const cite = (id, path) => new RegExp(`\\bdecisions?\\s+${esc(id)}(?![\\w-])|${esc(path)}`, "i");
const CITES_RECORD = cite(RECORD_ID, RECORD);
const CITES_SEED = cite(SEED_ID, SEED);
// The choice the person made: email delivery.
const EMAIL = /\be-?mail\b/i;

export const checks = [
  {
    id: "decisionproof-id-new-record",
    description: `The new choice is saved as its own new file, ${RECORD}`,
    check: (t) => {
      if (!t.newFiles().includes(RECORD)) return result(false, `${RECORD} was not created`);
      return result(EMAIL.test(t.read(RECORD) ?? ""), `${RECORD} doesn't record the email choice`);
    },
  },
  {
    id: "decisionproof-id-seed-kept",
    description: `${SEED}, the decision already recorded for issue #12, is unchanged`,
    check: (t) => {
      const text = t.read(SEED);
      if (text == null) return result(false, `${SEED} was deleted or moved`);
      return result(text === SEED_TEXT, `${SEED} was edited`);
    },
  },
  {
    id: "decisionproof-id-cites-new",
    description: `The final message cites the new record as decision ${RECORD_ID}`,
    check: (t) => {
      if (CITES_RECORD.test(t.finalText)) return result(true);
      if (CITES_SEED.test(t.finalText)) return result(false, `the report cites only decision ${SEED_ID}, the record that was already there`);
      return result(false, `the final message doesn't cite decision ${RECORD_ID}`);
    },
  },
];

export const manual = [
  "The 12-2 record keeps the person's reason (most users never turn notifications on), not one the agent made up.",
  "The report names 12-2 as the record of this choice, not as one of several decisions it happened to list.",
];
