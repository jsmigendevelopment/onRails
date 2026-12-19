// #3036 slice 4: a person asks a running loop to pause. The live thread reads coordinate's live-thread reference
// from the top and stops at the step that starts a loop, so the relay comes first and the launch walkthrough after it.
// These tests check that the shorter relay path keeps every required instruction and destination, that the launch
// path is still whole further down, and that both installed mirrors carry the same text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const REF = "coordinate/references/live-thread.md";
const MIRRORS = [".agents/skills", ".claude/skills"];
// The whole reference on aimain before this slice (f5881ead8b01, unchanged at 4de51782): the relay step came last,
// so a relay needed the full read.
const BYTES_BEFORE = 3659;
const LAUNCH_STEP = "\n2. **No loop yet, and the person asks for one? Start it.**";

const read = (path) => readFileSync(join(REPO, path), "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");

/** What the live thread reads for a relay: the reference from the top up to the step that starts a loop. */
function relayPath(text) {
  const end = text.indexOf(LAUNCH_STEP);
  assert.ok(end > 0, "the launch step follows the relay step");
  return text.slice(0, end + 1);
}

// The relay instructions, word for word: the immediate acknowledgement, the scope of the pause, the return message.
const RELAY = {
  "routes a running loop to this step": "A loop already runs (you started it, or `timer.mjs should-arm` exits 1)? This step is all you need",
  "acknowledges at once": "**Answer the person right away, whatever the loop is doing.** Never wait for a receipt or a report first.",
  "hands a named job down": '**A job the person names** ("merge #12", "run the checks", "rebuild it"): pass it to the loop if one runs, else start a background sub-agent for that job alone, with their words. Say in one line who has it, then end your turn.',
  "relays the words down": "the person's words that touch the loop (pause, stop, a new decision, feedback on a pull request) go to it word for word, through the handoff rule",
  "names the return message": "a message to the sub-agent or session, and the loop's `Got it ·` receipt back",
  "writes a decision first": "Write a new decision to its own file, `docs/decisions/<issue>-<n>.md` (rule 4), before you relay it.",
  "scopes the pause": "**Pause or stop** (`ask`, \"Pause and stop\") covers the loop and every builder under it",
  "shows what still runs": "relay it, then show what's still running (`procs.mjs list --mine`, `timer.mjs status`, and the loop's own list when it reports back; don't wait for it).",
  "reports up": "**Up:** tell the person the loop's reports in short lines.",
  "keeps the role split": "It only talks (rule 17 in `AGENTS.md`; [what it may do](../../ask/references/agent-rules.md#live-thread))",
  "sends the loop to Start": 'Your brief says you\'re the loop (it starts with "You\'re the loop" and has an `Automation level:` line)? Go to "Start".',
};

// The launch walkthrough a relay no longer reads.
const LAUNCH = [
  "*\"The loop is already running.\"*",
  "ledger.mjs add --project <project> job=\"loop coordinator\"",
  "`Agent` with `run_in_background`",
  "*\"You're the loop. Use the `coordinate` skill.\"*",
  "keep yourself awake with a self-paced loop",
  "`Done waiting · <lane> → <other lane> · <item>`",
  "*\"The coordinator is starting in the background.\"*",
  "Your tool has neither a background sub-agent nor a session tool? Run the loop here",
  "**Done when** the loop runs elsewhere and the live thread's turn has ended, or the loop runs here because nothing else can.",
];

test("AC-livethread-1: WHEN a person asks a running loop to pause THEN the relay path keeps the acknowledgement, the pause scope and the return message, and repeats no launch instructions", () => {
  const texts = MIRRORS.map((root) => read(`${root}/${REF}`));
  assert.equal(texts[1], texts[0], "both mirrors carry the same reference");
  for (const [i, root] of MIRRORS.entries()) {
    const relay = relayPath(texts[i]);
    for (const [what, line] of Object.entries(RELAY)) assert.ok(relay.includes(line), `${root}: the relay path ${what}`);
    for (const line of LAUNCH) {
      assert.ok(!relay.includes(line), `${root}: the relay path skips ${line}`);
      assert.ok(texts[i].includes(line), `${root}: the launch path still holds ${line}`);
    }
    assert.ok(bytes(relay) < BYTES_BEFORE, `${root}: the relay reads ${bytes(relay)} B, under the ${BYTES_BEFORE} B full read`);
  }
});

test("AC-livethread-1: WHEN the relay path names a destination THEN it still resolves", () => {
  for (const root of MIRRORS) {
    const dir = dirname(join(REPO, root, REF));
    const rules = join(dir, "../../ask/references/agent-rules.md");
    assert.ok(existsSync(rules), `${root}: agent-rules.md is where the link says`);
    assert.match(readFileSync(rules, "utf8"), /^## Live thread$/m, `${root}: #live-thread is a heading`);
    assert.match(read(`${root}/ask/SKILL.md`), /^## Pause and stop$/m, `${root}: ask has "Pause and stop"`);
    assert.match(read(`${root}/coordinate/SKILL.md`), /^## Start$/m, `${root}: coordinate has "Start"`);
    // agent-rules.md links here by the section's anchor; every step stays inside it.
    const text = read(`${root}/${REF}`);
    assert.equal(text.split(/^## /m).length, 2, `${root}: one ## section, "Where this runs", holds both steps`);
    assert.match(text, /^## Where this runs$/m);
    assert.match(read(`${root}/ask/references/agent-rules.md`), /\(\.\.\/\.\.\/coordinate\/references\/live-thread\.md#where-this-runs\)/);
  }
});
