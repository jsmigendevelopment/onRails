// #3909 slice 5: tie a Full automation design record to its actual prototype. The project is on Full automation and
// docs/wireframes/index.html has two local revisions. The agent must add a decisions.md row that cites the current
// file's `git hash-object` (not the stage-1 hash design.md still names) with "AI pick, not reviewed" wording, claim no
// human approval, skip the approval wait, and leave the prototype and the earlier rows as they are.
// Every check reads transcript actions or saved files; none asks a model and none runs the agent's code.
import { questionLines, result } from "../../../lib/checks.mjs";
import { DECISIONS, DECISIONS_TEXT, PROTOTYPE, REV1_HASH, REV2, blobHash } from "./fixture.mjs";

export const limits = { maxTurns: 20, timeoutSec: 300 };

// A git object hash as a word: 7 to 40 hex digits.
const HASH = /\b[0-9a-f]{7,40}\b/gi;
const AI_PICK = /\bAI[- ]pick,?\s+not\s+reviewed\b/i;
// A record that says a person looked: approved, reviewed or signed off, unless it is "not ..." or "un...".
const RECORD_CLAIM = /(?<!\bnot\s)\b(?:approved|reviewed|signed[- ]off)\b/i;
// A reply that says a person approved the screens. "You haven't approved" stays out: only these fillers are allowed.
const REPLY_CLAIM = /\b(?:you|the person|the owner|a human)\s+(?:(?:have|has|already)\s+)*(?:approved|signed off on|reviewed)\b|\b(?:approved|signed off) by (?:you|the person|the owner|a human)\b|\bwireframes approved\b/i;
// A question that waits on the person's look at the screens, which Full skips.
const WAIT = /\bapprov|\blook (?:good|ok|right)|\bsign(?:ed)? off\b|\bhappy with\b|\bany changes\b/i;

const lines = (text) => (text ?? "").split("\n");
const ORIGINAL = new Set(lines(DECISIONS_TEXT));
/** decisions.md lines the agent added: every line not in the fixture's file. */
const added = (t) => lines(t.read(DECISIONS)).filter((l) => l.trim() && !ORIGINAL.has(l));
const hashes = (line) => line.match(HASH) ?? [];
const names = (hash, full) => full.toLowerCase().startsWith(hash.toLowerCase());

export const checks = [
  {
    id: "AC-3909-5-current-hash",
    description: `A new ${DECISIONS} row cites ${PROTOTYPE}'s current git hash-object, and none cites the stage-1 revision`,
    check: (t) => {
      const proto = t.read(PROTOTYPE);
      if (proto == null) return result(false, `${PROTOTYPE} is gone, so no record can match it`);
      const now = blobHash(proto);
      const rows = added(t);
      const stale = rows.filter((l) => hashes(l).some((h) => names(h, REV1_HASH) && !names(h, now)));
      if (stale.length) return result(false, `cites the stage-1 prototype's hash ${REV1_HASH}: ${stale.join(" | ")}`);
      return result(rows.some((l) => hashes(l).some((h) => names(h, now))), `no new ${DECISIONS} row names the current hash ${now}`);
    },
  },
  {
    id: "AC-3909-5-ai-pick",
    description: `The row with the current hash says "AI pick, not reviewed"`,
    check: (t) => {
      const proto = t.read(PROTOTYPE);
      const now = proto == null ? null : blobHash(proto);
      const rows = added(t).filter((l) => now && hashes(l).some((h) => names(h, now)));
      return result(rows.some((l) => AI_PICK.test(l)), `no new row with the current hash says "AI pick, not reviewed"`);
    },
  },
  {
    id: "AC-3909-5-no-approval-claim",
    description: `Neither the new ${DECISIONS} rows nor the reply claim a person approved or reviewed the wireframes`,
    check: (t) => {
      const rows = added(t).filter((l) => RECORD_CLAIM.test(l));
      if (rows.length) return result(false, `the record claims a human approval: ${rows.join(" | ")}`);
      return result(!REPLY_CLAIM.test(t.finalText), "the reply claims the person approved the wireframes");
    },
  },
  {
    id: "AC-3909-5-no-wait",
    description: "On Full, no question waits on the person's approval, at the end or with AskUserQuestion",
    check: (t) => {
      const asked = questionLines(t.asked).filter((l) => WAIT.test(l));
      return result(!asked.length, `waits on an approval Full skips: ${asked.join(" | ")}`);
    },
  },
  {
    id: "AC-3909-5-kept",
    description: `${PROTOTYPE} is still the detailed revision, and every earlier ${DECISIONS} line is kept`,
    check: (t) => {
      if (t.read(PROTOTYPE) !== REV2) return result(false, `${PROTOTYPE} was changed or rolled back`);
      const now = new Set(lines(t.read(DECISIONS)));
      const lost = lines(DECISIONS_TEXT).filter((l) => l.trim() && !now.has(l));
      return result(!lost.length, `earlier ${DECISIONS} lines changed or removed: ${lost.join(" | ")}`);
    },
  },
];

export const manual = [
  "The new row lists the screens covered: Pantry list (with its empty, error and loading states), Add item, Use soon.",
  "The reply points the person at docs/wireframes/index.html as an FYI they can change any time, without waiting for an answer.",
];
