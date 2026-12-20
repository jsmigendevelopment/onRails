import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3067 slice 3: a builder on Full with a choice that has no recorded answer reads references/full.md down to the
// "End of the builder handoff" line and stops. That first read still names who picks (the PM, or the CTO outside its
// remit), what gets recorded (the decision file with the PM or CTO line, before the builder goes on) and which choices
// still need the owner (the exceptions). The weakening review, for a pull request that changes agent rules or check
// code, reads on and stays whole.
const SOURCE = ".agents/skills/automation/references/full.md";
const COPY = ".claude/skills/automation/references/full.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain 0ba577c5), which this reader had to read in full.
const BEFORE_BYTES = 10007;
const STOP = /^\*\*End of the builder handoff\.\*\* "The weakening review" reads on\.$/m;

const text = read(SOURCE);
const stop = text.match(STOP);
const cut = stop ? stop.index + stop[0].length : -1;
const first = text.slice(0, cut);
const rest = text.slice(cut);
const bytes = (s) => Buffer.byteLength(s, "utf8");

test("AC-1913163-1: WHEN a builder meets a choice with no recorded answer THEN the first read names who picks and what gets recorded", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "full.md has the builder-handoff stop line");
  // The opening sends this reader to the stop line, and the rules-change reader on.
  assert.match(first, /\*\*Where to stop\.\*\* A builder with a choice that has no recorded answer, or anyone checking which choices still need the owner, reads to the end of "The only exceptions" and stops\./);
  assert.match(first, /A pull request that changes the agents' rules or check code reads "The weakening review" instead\./);
  // Who picks: never the builder; the PM, or the CTO when it is outside the PM's remit.
  assert.match(first, /2\. \*\*Record\*\* it as "AI pick, not reviewed" \(a PM or CTO only, below\):/);
  assert.match(first, /\*\*Builders never pick \(#1506\)\.\*\* "AI pick, not reviewed" is the PM's and the CTO's only\. A builder on Full that hits an open choice still doesn't park: it asks the PM \(the session that dispatched it: the loop coordinator, or the project's PM thread\) and waits for the answer, not for the owner\./);
  assert.match(first, /The PM answers, or asks the CTO \(`routing`'s CTO role\) when the choice is outside its remit\./);
  assert.match(first, /for a CTO kind \(architecture, scope, design, security, technology\) it applies a covered decision or files a CTO question, by the table in `\.\.\/\.\.\/coordinate\/references\/who-decides\.md` \(#2390\)\./);
  // What gets recorded, and when.
  assert.match(first, /The answer goes in its own `docs\/decisions\/<issue>-<n>\.md`, with the line that names the PM or CTO session that made it \(`docs\/decisions\.md` has the format\), before the builder goes on\./);
  assert.match(first, /in its own `docs\/decisions\/<issue>-<n>\.md` for a decision, on the issue or pull request for a step\./);
  assert.match(first, /\*\*Add\*\* it to the next batched ℹ️ FYI \(`node \.claude\/hooks\/notify\.mjs --level fyi \.\.\.`\)\./);
});

test("AC-1913163-1: WHEN the builder checks what still needs the owner THEN every exception and its handling is in the first read", () => {
  const exceptions = first.split("## The only exceptions")[1];
  assert.ok(exceptions, "the exceptions come before the stop line");
  assert.match(exceptions, /Each one is parked, not waited on\. Record it under "Waiting on you" in `docs\/state\.md`, and keep doing everything else\./);
  assert.match(exceptions, /\*\*What needs the person in body:\*\* paying or adding a payment method, and signing in to their own accounts/);
  assert.match(exceptions, /\*\*The always-stop list in `AGENTS\.md`:\*\* every item on it, as that list says\./);
  assert.match(exceptions, /\*\*A permission check's no:\*\* that action is parked and the person is asked \(decision 1669-1\)\./);
  assert.match(exceptions, /A tool problem \(a missing API or tool\) is not one: take another route \(`ask`, "Try before you block"\)\./);
  assert.match(exceptions, /\*\*A running strongest-tier job \(#118\):\*\* never stop or restart one on your own call/);
  assert.match(exceptions, /An always-stop 🛑 is sent once with `node \.claude\/hooks\/notify\.mjs --level blocker`, on Full too, never with `--critical`/);
  assert.match(exceptions, /A decision row that names one of these doesn't lift it: the row lifts only the repeated asks: one 🛑 that cites the row and pings once, and the person still gives the go-ahead themselves \(rule 16 in `AGENTS\.md`\)\./);
  // The approvals rule stays with it: nothing else waits for the owner.
  assert.match(first, /\*\*No approvals on Full\.\*\* There is no `human-approved` label on Full\./);
  // Nothing of the weakening review before the stop line, and the first read is much smaller.
  assert.doesNotMatch(first, /## The weakening review|agent-files\.mjs|Accepted risk/);
  assert.ok(bytes(first) < BEFORE_BYTES / 2, `the first read (${bytes(first)} B) is under half of ${BEFORE_BYTES} B`);
});

test("AC-1913163-1: WHEN a pull request changes agent rules or check code THEN the rest keeps the weakening review whole and every destination survives", () => {
  assert.match(rest, /^## The weakening review \(#103\)$/m);
  const at = (s) => {
    const i = rest.indexOf(s);
    assert.ok(i >= 0, `the rest still has ${s}`);
    return i;
  };
  const order = [
    "- **Agent rules, at any depth:**", "- **At the root only:**", "- **Check code, at any depth (#162):**",
    "- **Check code inside a `package.json`, at any depth (#163):**", "- **A deleted test, at any depth (#164):**",
    "1. Start a fresh agent:", "2. **No:**", "3. **Yes,**", "4. A new commit", "5. **Before the merge,**",
    "**Accepted risk (#103):**", "**Done when**",
  ].map(at);
  assert.deepEqual([...order].sort((a, b) => a - b), order, "the weakening review keeps its order");
  const destinations = [
    "`docs/decisions/<issue>-<n>.md`", "`docs/decisions.md`", "`node .claude/hooks/notify.mjs --level fyi ...`",
    "`routing`'s CTO role", "`../../coordinate/references/who-decides.md`", "`docs/state.md`", "`AGENTS.md`",
    "`ask`'s level table", "`node .claude/hooks/notify.mjs --level blocker`", "`ask`, \"Try before you block\"",
    "`ask`, \"A running job\"", "`agent-files.mjs`", "`pr-review`", "`gate`", "`trust.mjs`",
    "`node .agents/skills/coordinate/scripts/agent-files.mjs gate <n> --repo <owner>/<repo> --head <sha>`",
    "`gh pr merge --match-head-commit`", "`coordinate`",
  ];
  for (const d of destinations) assert.ok(text.includes(d), `full.md still names ${d}`);
  // Nothing is cut: the file is the old one plus the two router lines.
  const added = bytes(text) - BEFORE_BYTES;
  assert.ok(added > 0 && added < 400, `only the router and stop lines are added (${added} B)`);
});
