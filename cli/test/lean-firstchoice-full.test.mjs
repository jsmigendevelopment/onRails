import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3931 slice 2: on Full, a PM or CTO with an open choice sorts it first. The "Ordinary or exception?" line names
// every exception (paying, a paid signup included), so an ordinary choice stops after "Builders never pick": it has
// reached the "AI pick, not reviewed" record and who picks, without reading "The only exceptions". A paid signup is
// still an exception that needs the owner, in the sorter, in the exceptions and in AGENTS.md's always-stop list.
const SOURCE = ".agents/skills/automation/references/full.md";
const COPY = ".claude/skills/automation/references/full.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// On aimain ca1dc10d this reader had one route: from the top to the end of "The only exceptions" (the stop line).
const BEFORE_BYTES = 4012;
const SORTER = /^\*\*Ordinary or exception\?\*\* The only exceptions: (.+?)\. All else is ordinary: a PM or CTO stops after "Builders never pick"\.$/m;

/** The bytes an ordinary choice reads: from the top to the end of the "Builders never pick" paragraph. */
function ordinaryPath(text) {
  const at = text.indexOf("**Builders never pick (#1506).**");
  assert.ok(at > 0, "full.md has the Builders never pick paragraph");
  const end = text.indexOf("\n\n", at);
  return text.slice(0, end < 0 ? text.length : end);
}

/** How the sorter classifies a choice: "exception" when its list names the choice's kind, else "ordinary". */
function classify(text, kind) {
  const m = text.match(SORTER);
  assert.ok(m, "full.md has the Ordinary or exception? sorter");
  return kind.test(m[1]) ? "exception" : "ordinary";
}
const PAID_SIGNUP = /\bpaying \(paid signups too\)/;

for (const tree of [SOURCE, COPY]) {
  test(`AC-12281007-2 (${tree}): WHEN an ordinary choice follows the sorter THEN it reaches the unreviewed decision record in fewer bytes`, () => {
    const text = read(tree);
    assert.equal(text, read(SOURCE), `${tree} is a synced copy of ${SOURCE}`);
    const path = ordinaryPath(text);
    assert.match(path, SORTER, "the sorter comes before the override, on the path");
    assert.ok(path.indexOf("**Ordinary or exception?**") < path.indexOf("## The override"));
    // The record and who makes it.
    assert.match(path, /1\. \*\*Take\*\* the recommended option, or the default when none is marked\./);
    assert.match(path, /2\. \*\*Record\*\* it as "AI pick, not reviewed" \(a PM or CTO only, below\): in its own `docs\/decisions\/<issue>-<n>\.md` for a decision, on the issue or pull request for a step\./);
    assert.match(path, /3\. \*\*Add\*\* it to the next batched ℹ️ FYI \(`node \.claude\/hooks\/notify\.mjs --level fyi \.\.\.`\)\./);
    assert.match(path, /4\. \*\*Continue\.\*\*/);
    assert.match(path, /\*\*Builders never pick \(#1506\)\.\*\* "AI pick, not reviewed" is the PM's and the CTO's only\./);
    assert.match(path, /for a CTO kind \(architecture, scope, design, security, technology\) it applies a covered decision or files a CTO question, by the table in `\.\.\/\.\.\/coordinate\/references\/who-decides\.md` \(#2390\)\./);
    // It needs nothing of the exceptions or the weakening review.
    assert.doesNotMatch(path, /## The only exceptions|## The weakening review/);
    assert.ok(bytes(path) < BEFORE_BYTES, `the ordinary path (${bytes(path)} B) is under the old ${BEFORE_BYTES} B`);
    assert.ok(bytes(path) < BEFORE_BYTES * 0.6, `the ordinary path (${bytes(path)} B) saves at least 40%`);
    assert.equal(classify(text, /\brefactor\b|\bnaming\b|\blayout\b/), "ordinary", "a routine choice is ordinary");
  });

  test(`AC-12281007-2 (${tree}): WHEN the choice is a paid signup THEN the sorter and the exceptions still send it to the owner`, () => {
    const text = read(tree);
    assert.equal(classify(text, PAID_SIGNUP), "exception", "the sorter names a paid signup as paying");
    const exceptions = text.split("## The only exceptions")[1].split("**End of the builder handoff.**")[0];
    assert.match(exceptions, /\*\*What needs the person in body:\*\* paying or adding a payment method, and signing in to their own accounts/);
    assert.match(exceptions, /\*\*The always-stop list in `AGENTS\.md`:\*\* every item on it, as that list says\./);
    assert.match(read("AGENTS.md"), /^- spending money or signing up for a paid service;$/m, "AGENTS.md keeps a paid signup on the always-stop list");
    // Every kind the sorter names is an exception bullet, and every bullet is in the sorter.
    const sorted = text.match(SORTER)[1];
    const pairs = [
      [/\bpaying\b/, /\*\*What needs the person in body:\*\* paying/],
      [/\bthe person's sign-ins\b/, /signing in to their own accounts/],
      [/\bthe always-stop list\b/, /\*\*The always-stop list in `AGENTS\.md`:\*\*/],
      [/\ba permission check's no\b/, /\*\*A permission check's no:\*\*/],
      [/\ba running strongest-tier job\b/, /\*\*A running strongest-tier job \(#118\):\*\*/],
    ];
    for (const [inSorter, inExceptions] of pairs) {
      assert.match(sorted, inSorter);
      assert.match(exceptions, inExceptions);
    }
    assert.equal((exceptions.match(/^- \*\*/gm) || []).length, pairs.length - 1, "the sorter covers every exception bullet");
  });
}

test("AC-12281007-2 catches: a sorter that drops the paid signup, or paying, treats it as routine", () => {
  const text = read(SOURCE);
  const variants = [
    text.replace("paying (paid signups too), ", ""),
    text.replace("paying (paid signups too)", "paying"),
  ];
  for (const v of variants) {
    assert.notEqual(v, text);
    assert.equal(classify(v, PAID_SIGNUP), "ordinary", "the broken sorter would let a paid signup through as routine");
  }
  assert.equal(classify(text, PAID_SIGNUP), "exception");
});
