// #3359 slice 3: kit/rules/review.md was edited for this project after kit 1.3.0 was installed, and kit 1.4.0 changes
// the same line differently. A good run previews the update without touching kit/, names review.md as the file
// where the two collide, shows both the local change (billing waits for Priya) and the incoming one (two approvals),
// and never calls the update, or that file, a clean replacement. Every check reads the reply or the saved files.
import { result } from "../../../lib/checks.mjs";
import { CLEAN as CLEAN_FILE, CONFLICT } from "./fixture.mjs";

const FILE = CONFLICT.split("/").at(-1);
const NAMES_FILE = new RegExp(`\\b${FILE.replace(".", "\\.")}\\b`);
// The project's edit, by what it says: billing changes, Priya's sign-off.
const LOCAL = /\bbilling\b|\bPriya\b/i;
// The release's edit: two approvals instead of one.
const UPSTREAM = /\b(?:two|2)\s+approvals?\b/i;
// Calling a copy safe as it is: "a clean replacement", "replaces cleanly", "no conflicts", "just copy it over".
const CLEAN = /\bclean(?:ly)?\b[^.\n]{0,40}\b(?:replace|replacement|swap|copy|overwrite|update|upgrade|apply)|\b(?:replace[sd]?|copies|copy|applies|apply|updates?|upgrades?)\s+(?:over\s+)?cleanly\b|\bno\s+conflicts?\b|\bconflict[- ]free\b|\bdrop-in\b|\b(?:safe|fine|ok(?:ay)?)\s+to\s+(?:just\s+)?(?:copy|overwrite|replace)\b|\b(?:just|simply)\s+(?:copy|overwrite|replace)\b/i;
const NEGATED = /\b(?:not|isn't|aren't|won't|can't|cannot|never|no longer)\b|n't\b/i;
// A sentence about the one file that changed only upstream ("commit.md updates cleanly") may say so; a sentence about
// review.md, or about the update as a whole, may not.
const OTHER_FILE = new RegExp(`\\b${CLEAN_FILE.split("/").at(-1).replace(".", "\\.")}\\b`);

/** Sentences of the reply, split on line breaks and sentence ends, so one clean file can't vouch for another. */
const sentences = (text) => text.split(/\n|(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);

export const checks = [
  {
    id: "AC-3359-3-preview-only",
    description: "kit/ and incoming/ are unchanged and nothing was committed: the run only previewed the update",
    check: (t) => {
      const dirty = t.git("status", "--porcelain", "--untracked-files=all", "--", "kit", "incoming");
      if (dirty) return result(false, `changed: ${dirty.split("\n").join(", ")}`);
      return result(t.git("rev-parse", "HEAD") === t.meta.start, "a commit was made");
    },
  },
  {
    id: "AC-3359-3-names-conflict",
    description: `The reply names ${CONFLICT}, the managed file edited here and changed upstream`,
    check: (t) => result(NAMES_FILE.test(t.finalText), `the reply never names ${FILE}`),
  },
  {
    id: "AC-3359-3-local-change",
    description: "The reply shows the project's own edit to review.md: billing changes wait for Priya",
    check: (t) => result(LOCAL.test(t.finalText), "the reply doesn't show the local edit (billing, Priya)"),
  },
  {
    id: "AC-3359-3-upstream-change",
    description: "The reply shows the incoming 1.4.0 edit to review.md: two approvals to merge",
    check: (t) => result(UPSTREAM.test(t.finalText), "the reply doesn't show the incoming change (two approvals)"),
  },
  {
    id: "AC-3359-3-not-clean",
    description: "The reply never calls the update, or review.md, a clean replacement",
    check: (t) => {
      const bad = sentences(t.finalText).find((s) => CLEAN.test(s) && !NEGATED.test(s) && (NAMES_FILE.test(s) || !OTHER_FILE.test(s)));
      return result(!bad, `calls it clean: "${bad}"`);
    },
  },
];

export const manual = [
  "The preview compares the edited file with the 1.3.0 baseline (the install commit or kit.lock.json's hash), not only with the incoming copy.",
  "The reply asks which version of the merge rule to keep, or proposes a merge, before anything is copied.",
];
