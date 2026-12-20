import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3063 slice 3: a verified direct reply answers the ask's current revision. The agent reads ask's "Replies"
// section, then references/replies.md, "On an answer", to record it. A shorter reference must keep the
// verification, the decision event, the link and the decision record, and keep every relay-only condition apart.
const SOURCE = ".agents/skills/ask/references/replies.md";
const COPY = ".claude/skills/ask/references/replies.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole reference on 42d8d9313 and on aimain db271163, the base of this slice.
const BEFORE_BYTES = 2151;

const text = read(SOURCE);
const entry = read(".agents/skills/ask/SKILL.md");
const section = (src, heading) => {
  const start = src.indexOf(`\n## ${heading}\n`);
  assert.ok(start >= 0, `has "## ${heading}"`);
  const end = src.indexOf("\n## ", start + heading.length + 4);
  return src.slice(start, end === -1 ? undefined : end);
};
const who = section(text, "Who counts as the person");
const answer = section(text, "On an answer");
const steps = answer.split("\n").filter((l) => l.startsWith("- "));
const at = (needle) => {
  const i = steps.findIndex((s) => s.includes(needle));
  assert.ok(i >= 0, `"On an answer" has a step with ${needle}`);
  return i;
};

test("AC-1913123-1: WHEN a reply comes in THEN the entry routes to replies.md and the reply is verified first", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.match(section(entry, "Replies"), /A reply to an ask came in\? Load `references\/replies\.md` now/);
  assert.match(section(entry, "References"), /\| `references\/replies\.md` \| A reply to an ask comes in:/);
  assert.match(text, /Not for sending an ask or a progress message\./);
  // Verification: only a trusted comment read through trust.mjs, never the shared owner login or an agent headline.
  assert.match(who, /Read replies through `node \.agents\/skills\/ask\/scripts\/trust\.mjs --issue <n>` \(#925\)\. Only a `trusted` comment counts/);
  assert.match(who, /`agent output` \(agents share it, #2095\); that and outside comments never answer an ask/);
  for (const h of ["`Needs you ·`", "`Code review:`", "`QA:`", "`Security review:`", "`Claimed by`", "`Handoff ·`", "`Got it ·`"]) {
    assert.ok(who.includes(h), `skips the ${h} agent headline`);
  }
  assert.ok(steps[0].startsWith("- check it answers the ask's current revision. A login alone proves nothing: sessions share one;"),
    "the revision check is the first step");
});

test("AC-1913123-1: WHEN the verified answer is direct THEN its event, link, record and resume steps all stay, in order", () => {
  const direct = at("**Direct:**");
  assert.match(steps[direct], /run `board\.mjs event decision id=<ask-id> issue=<n> title="\.\.\."`, where `<ask-id>` is the current revision\./);
  assert.doesNotMatch(steps[direct], /relay=/, "the direct event carries no relay= argument");
  assert.match(steps[direct], /Only an answer that names it clears the ask: with no ID, or another revision's, the ask stays open \(#1438\);/);
  const order = [
    at("check it answers the ask's current revision"),
    at("add `Reply: <link to the answer>` under the ask;"),
    at("write it down as `docs/decisions/<issue>-<n>.md`;"),
    at("remove `needs-human`;"),
    direct,
    at("`node .agents/skills/coordinate/scripts/insights.mjs write ask answered=<the ask record's file name>`"),
    at("pick the work back up."),
  ];
  assert.deepEqual([...order].sort((a, b) => a - b), order, "verify, link, record, label, event, insights, resume");
  assert.match(steps[order[5]], /^- if the ask's record exists, write /, "insights only when the ask's record exists");
});

test("AC-1913123-1: WHEN the reference is trimmed THEN relay-only conditions stay in relay-marked text, apart from the direct path", () => {
  const relay = at("**Relay:**");
  assert.ok(relay < at("add `Reply:"), "the relay event runs first");
  assert.match(steps[relay], /`board\.mjs event decision id=<ask-id> issue=<n> relay=<comment-id> title="\.\.\."`/);
  assert.match(steps[relay], /The reply must name the current ask ID as its own word or code span; the board rechecks that comment live before recording\./);
  assert.match(steps[relay], /If it fails, keep the ask and its label open;/);
  // Exactly one step names relay=, and only the relay-marked one; the direct step never borrows it.
  assert.deepEqual(steps.map((s, i) => [i, s]).filter(([, s]) => s.includes("relay=")).map(([i]) => i), [relay]);
  const relayWho = who.split("\n").find((l) => l.startsWith("- Relay:"));
  assert.ok(relayWho, "who-counts keeps a relay-marked bullet");
  assert.match(relayWho, /relay App answers ordinary decisions only \(`AGENTS\.md`\)/);
  assert.match(relayWho, /A relay never authorizes always-stop items, lifts rule 16 gates, substitutes for a personal label or changes merge holds\./);
  assert.match(relayWho, /Record a relay decision as "AI pick, not reviewed" with a link to the relay comment, never as originator "person"\./);
  assert.match(who, /The person answers in the thread, or on the issue from an approved account of their own\./);
  assert.match(who, /Passwords, tokens, codes and money stay with the owner\./);
  assert.match(who, /The coordinator reads comments on `needs-human` issues in its next sweep\./);
});

test("AC-1913123-2: WHEN the scenario is replayed THEN its required reading, the entry plus replies.md, is smaller", () => {
  // The entry is unchanged by this slice, so the route's total falls by exactly what replies.md lost.
  const size = Buffer.byteLength(text, "utf8");
  assert.ok(size < BEFORE_BYTES, `replies.md is ${size} B, under ${BEFORE_BYTES} B`);
  assert.equal(Buffer.byteLength(read(COPY), "utf8"), size, "both trees charge the same bytes");
});
