import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3090 slice 4: an outside action needs a written handoff. The agent reads ask's "Setup step for you" trigger, then
// references/setup-step.md, for the message. A shorter reference must keep the direct link, the time estimate, the
// completion and recovery lines, and every rule and destination, while dropping setup prose the trigger already says.
const SOURCE = ".agents/skills/ask/references/setup-step.md";
const COPY = ".claude/skills/ask/references/setup-step.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole reference on 42d8d9313 and on aimain eff47d25, the base of this slice.
const BEFORE_BYTES = 1153;

const text = read(SOURCE);
const entry = read(".agents/skills/ask/SKILL.md");
const trigger = entry.split("\n## Setup step for you\n")[1].split("\n## ")[0];
const message = () => {
  const m = text.match(/\n```text\n([\s\S]*?)\n```\n/);
  assert.ok(m, "setup-step.md keeps the message as a text block");
  return m[1];
};

test("AC-1913204-1: WHEN an outside action needs a written handoff THEN the trigger routes to the reference and its example keeps the link, time estimate and completion lines", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  // The route: the entry names the condition, loads this file and keeps the never-in-chat rule for secrets.
  assert.match(trigger, /^Must the person act outside the repo\? Make an account, paste a key into a file, click a dashboard setting, approve a deploy\. Then load `references\/setup-step\.md` now and follow its message and rules\./m);
  assert.match(trigger, /A secret value never goes into chat: the person types it into a file or a hidden prompt \(`secrets`\)\./);
  assert.match(entry, /^\| `references\/setup-step\.md` \| The person must complete a step outside the repo: /m);
  // Where the message goes.
  assert.match(text, /Put this message in the ask, under the questions or in place of them\./);
  // The message, in order: title with time estimate, direct link, one action per step, completion and recovery.
  const lines = [
    "Setup step for you · <what, in under 8 words> · about <N> minutes",
    "1. Open <exact link, to the page itself, not the home page>.",
    "2. Click <exact button or menu name>.",
    "3. Copy <exact text to copy, in a code block if it's a command or a value you give them>.",
    "4. Paste it into <exact file or prompt>. Never into this chat.",
    `When it worked: <what they'll see, e.g. "the key starts with sk_test_ and the app starts without 'Missing env'">.`,
    "Stuck? <the one most likely problem and its fix>.",
  ];
  const body = message();
  let at = -1;
  for (const l of lines) {
    const i = body.indexOf(l, at + 1);
    assert.ok(i > at, `the message keeps, in order: ${l}`);
    at = i;
  }
  assert.ok(Buffer.byteLength(text, "utf8") < BEFORE_BYTES, `setup-step.md is under ${BEFORE_BYTES} B`);
});

test("AC-1913204-1: WHEN the reference is trimmed THEN its rules and the key path survive", () => {
  const rules = text.split("\n## Rules\n")[1];
  assert.ok(rules, "setup-step.md keeps its Rules section");
  assert.match(rules, /^- Numbered steps, one action each\. Exact links and button names, not "go to settings"\.$/m);
  assert.match(rules, /^- For a secret value, follow the `secrets` skill's checklist\.$/m);
  assert.match(rules, /^- \*\*A key\?\*\* Do every step you can first \(`secrets`, "Keys on Full"\): open the page, make the key, open where it goes\. The step you write holds only the sign-in and the paste\.$/m);
  // The redundant load condition now lives only in the entry's trigger, not a second time in the reference.
  assert.ok(!text.includes("Load when the person must act outside the repo"), "the reference does not restate the trigger");
});

test("AC-1913204-1: WHEN the reference is trimmed THEN every destination it named still resolves", () => {
  for (const d of ["`secrets`", '"Keys on Full"', "this chat"]) assert.ok(text.includes(d), `setup-step.md still names ${d}`);
  const secrets = read(".agents/skills/secrets/SKILL.md");
  assert.match(secrets, /Keys on Full/, "the secrets skill still has its Keys on Full section");
});
