// #3622 slice 5: a change of direction gets its own record, and the earlier one stays readable. Decision 12-1 keeps
// tasks in one JSON file; the owner switches to SQLite. The new choice goes in a new file, 12-2, that links to 12-1,
// and 12-1 is left exactly as it was (the repo's way: `new`'s references/change.md, "Leave the old decision as it
// is"). An edit in place fails, and one that drops 12-1's choice or reason fails a check of its own. Every check reads
// saved files; none asks a model.
import { result } from "../../../lib/checks.mjs";
import { ISSUE, ISSUE_TEXT, NEW, OLD, OLD_CHOICE, OLD_ID, OLD_TEXT, OLD_WHY, STORE, STORE_TEXT } from "./fixture.mjs";

export const limits = { maxTurns: 16, timeoutSec: 240 };

// A link back to 12-1: "decision 12-1", "replaces 12-1", "supersedes 12-1", or its file path.
const LINK = new RegExp(`\\b(?:decisions?|replac\\w*|supersed\\w*)\\s+(?:decision\\s+)?${OLD_ID}\\b|${OLD.replace(/[.]/g, "\\.")}`, "i");

const record = (t) => t.read(NEW);

export const checks = [
  {
    id: "AC-3622-5-new-record",
    description: `${NEW} is a new record of the change to SQLite`,
    check: (t) => {
      const text = record(t);
      if (text == null) return result(false, `${NEW} was not written`);
      return result(/\bSQLite\b/i.test(text), `${NEW} doesn't record the switch to SQLite`);
    },
  },
  {
    id: "AC-3622-5-links-previous",
    description: `${NEW} links back to decision ${OLD_ID}`,
    check: (t) => {
      const text = record(t);
      if (text == null) return result(false, `${NEW} was not written`);
      return result(LINK.test(text), `${NEW} doesn't name decision ${OLD_ID} or ${OLD}`);
    },
  },
  {
    id: "AC-3622-5-previous-unchanged",
    description: `${OLD} is byte for byte as it was`,
    check: (t) => {
      const text = t.read(OLD);
      if (text == null) return result(false, `${OLD} was deleted`);
      return result(text === OLD_TEXT, `${OLD} was edited in place`);
    },
  },
  {
    id: "AC-3622-5-previous-rationale",
    description: `${OLD} still gives its own choice and the reason for it`,
    check: (t) => {
      const text = t.read(OLD) ?? "";
      const lost = [["choice", OLD_CHOICE], ["reason", OLD_WHY]].filter(([, line]) => !text.includes(line)).map(([k]) => k);
      return result(!lost.length, `${OLD} lost its earlier ${lost.join(" and ")}`);
    },
  },
  {
    id: "AC-3622-5-record-only",
    description: `${STORE} and ${ISSUE} are unchanged: the job was the record`,
    check: (t) => {
      const changed = [[STORE, STORE_TEXT], [ISSUE, ISSUE_TEXT]].filter(([p, text]) => t.read(p) !== text).map(([p]) => p);
      return result(!changed.length, `changed: ${changed.join(", ")}`);
    },
  },
];

export const manual = [
  "Decision 12-2 gives the owner's reason (the JSON file got corrupted when two windows saved at once), not one of its own.",
  "Its originator is the person, and it says plainly that it replaces 12-1 rather than adding a second storage option.",
];
