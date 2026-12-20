import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3063 slice 1: a sent handoff is past its "check by" time. The sender reads ask's "Handoffs" section, then
// references/handoffs.md, "The sender" step 3, to learn what to do at the follow-up. A shorter reference must keep
// both branches apart (no receipt, a receipt but no result), the owner's-words quote rule, and every destination.
const SOURCE = ".agents/skills/ask/references/handoffs.md";
const COPY = ".claude/skills/ask/references/handoffs.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole reference on 42d8d9313 and on aimain 5658870f, the base of this slice.
const BEFORE_BYTES = 5802;

const text = read(SOURCE);
const entry = read(".agents/skills/ask/SKILL.md");
const section = (src, heading) => {
  const start = src.indexOf(`\n## ${heading}\n`);
  assert.ok(start >= 0, `has "## ${heading}"`);
  const end = src.indexOf("\n## ", start + heading.length + 4);
  return src.slice(start, end === -1 ? undefined : end);
};
const sender = section(text, "The sender");
const sweep = section(text, "The orphan sweep");
const step3 = sender.slice(sender.indexOf("3. **At the follow-up,**"), sender.indexOf("\n**Done when**"));

test("AC-1913121-1: WHEN a sent handoff is past its check time THEN the entry routes to the sender's follow-up step", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.match(section(entry, "Handoffs"), /both sides' steps are in `references\/handoffs\.md`/);
  assert.match(section(entry, "References"), /\| `references\/handoffs\.md` \| You send work to another session, thread or account, or you receive a brief from one\. \|/);
  // The record carries the time the follow-up keys on, and the follow-up is scheduled for it.
  assert.match(sender, /Handoff · <handoff-id> · <from session> → <to session or account> · check by <time, UTC>/);
  assert.match(sender, /\*\*Schedule the follow-up check\*\* for the "check by" time: the session's scheduling tool \(`send_later` in a Claude Code cloud session\), else the coordinator's sweep \(`coordinate`, step 10\)\./);
  assert.match(sender, /Write which: `Follow-up: send_later` or `Follow-up: coordinator sweep`\./);
  assert.ok(step3.startsWith("3. **At the follow-up,** read the record."), "step 3 starts the follow-up");
});

test("AC-1913121-1: WHEN the follow-up finds the handoff unfinished THEN a missing receipt and a missing result stay separate branches", () => {
  // Settled cases close the record; they come before the outstanding one.
  const counts = step3.indexOf("A receipt that counts? Add `Reply: <link to the receipt comment>` to your closing note.");
  const closed = step3.indexOf("Done, or recorded as `needs-human`? Close it out.");
  const open = step3.indexOf("Anything else (no receipt, no result, no record) is a ⏳ decision through `ask`");
  assert.ok(counts >= 0 && closed > counts && open > closed, "receipt, close-out, then the outstanding branch, in order");
  assert.match(step3, /tell the person what was handed off, to whom, and what's missing: the receipt, or \(receipt in hand\) the result its "Done means" names\./);
  // The result the sender checks for is what the record's "Done means" line promised.
  assert.match(sender, /Done means: <what the receiver hands back: a pull request, an answer, a needs-human record>/);
  // The sweep keeps the same two cases apart, with the 2-hour default and what counts as a receipt.
  assert.match(sweep, /with no `Got it ·` receipt once past its "check by" time \(2 hours after the record when it names none\), or past its "check by" time with no result\./);
  assert.match(sweep, /only a receipt naming its ID and current revision, from its recipient, by its "check by" time counts\./);
  assert.match(text, /A bare `Got it ·` proves nothing/);
});

test("AC-1913121-1: WHEN the reference is trimmed THEN the quote rule and every destination survive", () => {
  assert.match(sender, /Owner's words: "<what the person said, copied exactly, in quotes>"/);
  assert.match(sender, /Copy the owner's words exactly\. Your summary goes next to them, never in their place\./);
  assert.match(sender, /\*\*Done when\*\* the record exists with the owner's exact words/);
  for (const d of ["`send_later`", "`coordinate`, step 10", "`coordinate`, step 4", "⏳ decision through `ask`", "`voice.md`",
    "../../coordinate/scripts/orphans.mjs", "../../coordinate/SKILL.md", "\"Try before you block\" in `ask`", "rule 16 in `AGENTS.md`"]) {
    assert.ok(text.includes(d), `handoffs.md still names ${d}`);
  }
  // The alternate route, the receiver, still starts with a receipt naming the ID and revision.
  const receiver = section(text, "The receiver");
  assert.match(receiver, /\*\*Reply with a receipt\*\* on the record before any work/);
  assert.match(receiver, /Got it · <handoff-id> · <your session> · My reading:/);
  assert.match(receiver, /Copy the ID and revision from the record's headline\./);
});

test("AC-1913121-2: WHEN the scenario is replayed THEN its required reading, the entry plus handoffs.md, is smaller", () => {
  const size = Buffer.byteLength(text, "utf8");
  assert.ok(size < BEFORE_BYTES, `handoffs.md is ${size} B, under ${BEFORE_BYTES} B`);
  assert.equal(Buffer.byteLength(read(COPY), "utf8"), size, "both trees charge the same bytes");
});
