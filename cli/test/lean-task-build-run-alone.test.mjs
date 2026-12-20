import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3069 slice 4: a builder the person started, alone, can't tell what the issue means. The agent reads build step 2,
// which escalates through `ask` and sends a solo run to references/run-alone.md, "Unclear issue (step 2)". That
// section hands on to the finish's step 3. A shorter reference must not lose the escalation route, the exact claim
// line, a finish step, the completion condition, or the in-the-loop alternate path.
const SOURCE = ".agents/skills/build/references/run-alone.md";
const COPY = ".claude/skills/build/references/run-alone.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole reference on 42d8d9313 and on aimain db271163, the base of this slice.
const BEFORE_BYTES = 1418;

const text = read(SOURCE);
const entry = read(".agents/skills/build/SKILL.md");
const step = (n) => entry.split("\n").find((l) => l.startsWith(`${n}. `)) ?? "";
// Step 3 with its sub-bullets, where the "Run alone" claim rule lives.
const stepThree = entry.split("\n3. ")[1].split("\n4. ")[0];
const section = (title) => {
  const parts = text.split(`\n## ${title}\n`);
  assert.equal(parts.length, 2, `run-alone.md has one "## ${title}" section`);
  return parts[1].split("\n## ")[0];
};
const line = (body, start) => {
  const l = body.split("\n").find((x) => x.startsWith(start));
  assert.ok(l, `run-alone.md has a line starting ${start}`);
  return l;
};

test("AC-1913184-1: WHEN a solo builder cannot determine what an issue means THEN build step 2 escalates and routes to run-alone.md", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  const two = step(2);
  // The escalation step: ask, don't guess, through `ask`, then stop.
  assert.match(two, /^2\. \*\*Unclear\? Ask, don't guess\.\*\* An unclear issue, one with a `\[NEEDS CLARIFICATION\]` marker, or a brief your reading doesn't match, is a ⏳ decision\./);
  assert.match(two, /Use the `ask` skill: comment up to three questions, each with your recommended answer, label it `needs-human`, ping, and stop work on this issue\./);
  assert.match(two, /Run alone\? Start the next ready issue \(step 14, "Run alone"\); there's no branch of this one to take on\./);
  assert.match(two, /If the work would hit the always-stop list, it's a 🛑 blocker instead\./);
  assert.match(entry, /^\| `references\/run-alone\.md` \| Steps 2, 3 and 14, and you run alone\. Never when the loop or the live thread launched you\. \|$/m);
  // The reference's own route for this scenario: no branch, then the finish's step 3.
  const unclear = section("Unclear issue (step 2)");
  assert.match(unclear, /You asked and stopped \(build step 2\)\? No branch to take on: do the finish's step 3 to start the next ready issue\./);
  const three = line(section("The finish (step 14)"), "3. ");
  assert.match(three, /^3\. \*\*Otherwise, keep the loop moving:\*\* open `coordinate` and run it from here\. It takes your branch, if any, through review and merge, and starts the next ready issue\.$/);
  assert.ok(Buffer.byteLength(text, "utf8") < BEFORE_BYTES, `run-alone.md is under ${BEFORE_BYTES} B`);
});

test("AC-1913184-1: WHEN the reference is trimmed THEN the exact claim format and the never-a-second rule stay", () => {
  const claim = section("The claim (step 3)");
  assert.match(claim, /The loop's local checks run only a branch a claim names\./);
  assert.match(claim, /Comment one, as `coordinate` step 3 writes it:/);
  assert.match(claim, /^```\nClaimed by <session> at <time> · branch <your branch>\n```$/m);
  assert.match(claim, /never comment a second\./);
  assert.match(stepThree, /claim only if no claim on the issue names your branch: never a second claim\./);
});

test("AC-1913184-1: WHEN the finish is followed THEN every step and the completion conditions survive, in order", () => {
  const finish = section("The finish (step 14)");
  const want = [
    /^1\. \*\*Give the try line:\*\* what to open and do to see the change\.$/m,
    /^2\. \*\*Hands-on\*\* automation \("Automation level" in `docs\/stack\.md`\)\? Stop here and report the branch, its checks and the try line\. Open nothing more\.$/m,
    /^3\. \*\*Otherwise, keep the loop moving:\*\*/m,
    /^4\. \*\*The timer check:\*\* `coordinate` arms a sweep timer only if `node \.agents\/skills\/coordinate\/scripts\/timer\.mjs should-arm` exits 0: none is live\. Exit 1: one is live, arm nothing\.$/m,
    /^5\. \*\*Stop\*\* only on a 🛑 blocker with nothing else that can move\.$/m,
    /^\*\*Done when\*\* the next ready issue has started, or you said why nothing can\.$/m,
  ];
  let at = -1;
  for (const re of want) {
    const m = finish.match(re);
    assert.ok(m, `the finish keeps ${re}`);
    assert.ok(m.index > at, `the finish keeps ${re} in order`);
    at = m.index;
  }
});

test("AC-1913184-1: WHEN the loop or the live thread launched the builder THEN the alternate path still skips this file", () => {
  const intro = text.split("\n## ")[0];
  assert.match(intro, /Only for a builder the person started, with no coordinator or live thread above it\./);
  assert.match(intro, /Launched by the loop or the live thread\? Skip this: the coordinator claims; finish by step 14's in-the-loop path\./);
  assert.match(stepThree, /In the loop, the claim is the coordinator's\./);
  for (const d of ["`coordinate` step 3", "`docs/stack.md`", "timer.mjs should-arm", "build step 2", "step 14"]) {
    assert.ok(text.includes(d), `run-alone.md still names ${d}`);
  }
});
