import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3069 slice 3: a new commit lands after a hardware check was asked for. The agent reads ask's trigger, then
// references/owner-check.md, to learn the old ask is stale, when to ask again and what each level does. A shorter
// reference must not lose the settled-revision rule, the Below Full or On Full path, or a destination.
const SOURCE = ".agents/skills/ask/references/owner-check.md";
const COPY = ".claude/skills/ask/references/owner-check.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole reference on 42d8d9313 and on aimain 57f67e9e, the base of this slice.
const BEFORE_BYTES = 1312;

const text = read(SOURCE);
const entry = read(".agents/skills/ask/SKILL.md");
const trigger = entry.split("\n## A check only the person can run\n")[1].split("\n## ")[0];
const bullet = (label) => {
  const line = text.split("\n").find((l) => l.startsWith(`- **${label}`));
  assert.ok(line, `owner-check.md has the "${label}" rule`);
  return line;
};

test("AC-1913183-1: WHEN a new commit follows a hardware request THEN the trigger routes to the reference, which keeps the settled-revision rule", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  // The route: the entry names the condition and loads this file, with the stale-ask rule inline.
  assert.match(trigger, /^A check needs real hardware, an init system or a device the sandbox can't run\? Load `references\/owner-check\.md` now and follow it\./m);
  assert.match(trigger, /A new commit makes the ask stale: don't ask again until the head stops moving\./);
  // Ask last, on one exact revision.
  assert.match(bullet("Ask last, once."), /Only after every review pass is green and the head is checked on main merged in \(`coordinate`, step 7\)\./);
  assert.match(bullet("Name the exact sha:"), /`Try <check> on <sha>`\. That revision only\./);
  // The stale rule: what moves the head, and one ask per settled head.
  const stale = bullet("A new commit makes the ask stale.");
  assert.match(stale, /A fix or main merge moves the head\./);
  assert.match(stale, /Don't ask again until the head stops moving: one ask per settled head, never one per push\./);
  // The worked example walks the same scenario: an early push, a green ask, then a late merge that makes it stale.
  const steps = [
    "Pull request #41 adds a systemd unit. The sandbox can't run `systemctl --user start app`.",
    "1. Fix round 1 pushes `a1b2c3d` before the review is green: don't ask.",
    "2. All passes green, step 7 merges main: head `e4f5a6b`, checks pass. Below Full, ask `Try systemctl --user start app on e4f5a6b`.",
    "3. A late main merge moves the head to `0c9d8e7` first. The ask on `e4f5a6b` is stale. Wait until the head stops moving, then ask once on `0c9d8e7`.",
  ];
  let at = text.indexOf("\n## Example\n");
  assert.ok(at > 0, "owner-check.md keeps its example");
  for (const s of steps) {
    const i = text.indexOf(s, at);
    assert.ok(i >= 0, `the example keeps, in order: ${s}`);
    at = i + s.length;
  }
  assert.ok(Buffer.byteLength(text, "utf8") < BEFORE_BYTES, `owner-check.md is under ${BEFORE_BYTES} B`);
});

test("AC-1913183-1: WHEN the settled head is asked about THEN Below Full and On Full stay separate paths", () => {
  const below = bullet("Below Full:");
  assert.match(below, /one ⏳ decision \(the main file's steps 0 to 6\)\. The pull request waits; other work goes on\./);
  assert.doesNotMatch(below, /FYI|263-1/);
  const full = bullet("On Full:");
  assert.match(full, /nothing waits on it \(decision 263-1\)\./);
  assert.match(full, /Merge on the agents' checks and put the check, with the merged sha, in the next ℹ️ FYI\./);
  assert.match(full, /A failure the person reports is a bug issue\./);
  assert.doesNotMatch(full, /⏳/);
  assert.ok(text.indexOf(below) < text.indexOf(full), "Below Full comes before On Full");
});

test("AC-1913183-1: WHEN the reference is trimmed THEN every destination it named survives", () => {
  for (const d of ["`coordinate`, step 7", "the main file's steps 0 to 6", "decision 263-1", "ℹ️ FYI", "⏳ decision"]) {
    assert.ok(text.includes(d), `owner-check.md still names ${d}`);
  }
  assert.match(read("docs/decisions/263-1.md"), /AI pick, not reviewed/);
});
