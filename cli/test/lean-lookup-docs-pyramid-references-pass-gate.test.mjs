// #3973 slice 4: references/pass-gate.md, read when a pass ends, says the same in fewer bytes. The test walks the case
// (a pass ends while the owner is away): the reader finds the audit (step 1) and the try list (step 3), and tells what
// continues on Full, below Full under /afk, and on Hands-on. Both copies (source and kit mirror) are checked. A local
// in-memory control drops one instruction and must fail. No network, no live actions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const REF = ".agents/docs/pyramid/references/pass-gate.md";
const COPIES = [REF, `plugin/cli/kit/files/core/${REF}`];
// UTF-8 bytes of the file at ca1dc10d (the issue's base), the ceiling the shorter file must stay under.
const BYTES_BEFORE = 11387;

const read = (rel) => readFileSync(`${ROOT}${rel}`, "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");

/** One `## ` section's text, heading included, or "" when the heading is gone. */
function section(text, heading) {
  const at = text.indexOf(`\n## ${heading}\n`);
  if (at < 0) return "";
  const next = text.indexOf("\n## ", at + 1);
  return text.slice(at + 1, next < 0 ? undefined : next);
}

/** Step n of "## Steps", up to the next step or the Full paragraph. */
const step = (text, n) => (new RegExp(`^${n}\\. \\*\\*[\\s\\S]*?(?=^${n + 1}\\. |^\\*\\*On Full)`, "m").exec(text) ?? [""])[0];

// Headings callers and readers rely on, in order.
const HEADINGS = ["The next goal's issues", "Steps", "Sampling a journey that looks done", "Who does what", "After the MVP's last pass"];

/** Problems on the owner-away path, or [] when the reader finds the audit, the try list and each level's rule. */
function problems(text) {
  const out = [];
  let at = -1;
  for (const h of HEADINGS) {
    const next = text.indexOf(`\n## ${h}\n`, at + 1);
    if (next < 0) out.push(`heading missing or out of order: ${h}`);
    else at = next;
  }
  if (!/^A pass is done when every issue in its milestone is merged\. Steps 1 and 2 need no person: they start at once/m.test(text)) {
    out.push("the intro no longer says steps 1 and 2 need no person");
  }
  // The audit: a fresh, read-only agent with its prompt and its report shape.
  const audit = step(text, 1);
  if (!/^1\. \*\*A fresh audit\.\*\*/.test(audit)) out.push("step 1 is not the audit");
  if (!/Read `\.agents\/docs\/pyramid\/references\/pass-gate\.md` and audit pass <N>\./.test(audit)) out.push("the auditor's prompt is gone");
  if (!/edit nothing/.test(audit)) out.push("the audit is no longer read-only");
  if (!/`\[gap\|drift\|shortcut\] <what> · <file or screen> → <fix>`/.test(audit)) out.push("the audit's finding line is gone");
  // The try list: where it comes from, and the question.
  const tries = step(text, 3);
  if (!/^3\. \*\*The person tries it\*\* \(on Full, `qa`: below\)/.test(tries)) out.push("step 3 is not the try-out");
  if (!/the "To try" list from `docs\/state\.md`/.test(tries)) out.push("the try list's source is gone");
  if (!/without holding up steps 1 and 2/.test(tries)) out.push("the try-out no longer runs beside steps 1 and 2");
  // What continues under each automation level.
  const full = text.split("\n").find((l) => l.startsWith("**On Full automation, the gate doesn't wait**")) ?? "";
  if (!full) out.push("the Full paragraph is gone");
  if (full && !/Step 3 is `qa`/.test(full)) out.push("on Full, qa no longer tries the list");
  if (full && !/Step 4 runs from the QA findings and the audit/.test(full)) out.push("on Full, the re-plan no longer runs");
  if (full && !/one ℹ️ FYI/.test(full)) out.push("on Full, the FYI is gone");
  if (!/Below Full, ask first/.test(step(text, 4))) out.push("below Full, the re-plan no longer asks first");
  const who = section(text, "Who does what");
  if (!/\*\*The coordinator\*\* starts steps 1 and 2/.test(who)) out.push("the coordinator no longer starts steps 1 and 2");
  if (!/keeps building gate work/.test(who)) out.push("the coordinator no longer keeps building gate work");
  const afk = who.split("\n").find((l) => l.startsWith("- **Under `/afk`,**")) ?? "";
  if (!/Below Full it stops when the gate work runs out: steps 3 and 4 wait for the person\./.test(afk)) {
    out.push("under /afk below Full, the stop rule is gone");
  }
  const hands = who.split("\n").find((l) => l.startsWith("- **Hands-on**")) ?? "";
  if (!/no loop: the person starts each step and each builder/.test(hands)) out.push("the Hands-on rule is gone");
  return out;
}

test("AC-4: WHEN a pass ends while the owner is away THEN the reader finds the audit and try list and what continues per automation level, in fewer bytes per copy", () => {
  const [source, mirror] = COPIES.map(read);
  assert.equal(mirror, source, "the kit mirror is the same text");
  for (const [i, text] of [source, mirror].entries()) {
    assert.deepEqual(problems(text), [], `${COPIES[i]}: the owner-away path is complete`);
    assert.ok(bytes(text) < BYTES_BEFORE, `${COPIES[i]}: ${bytes(text)} B is under ${BYTES_BEFORE} B`);
  }
  // Callers still find it: the entry's References row and the Full rule's section name.
  assert.match(read(".agents/docs/pyramid/README.md"), /^\| `references\/pass-gate\.md` \| Every issue in the current pass is merged, or you're re-planning at a gate\. \|$/m);
});

test("AC-4 control: an in-memory copy that drops a required instruction fails", () => {
  const text = read(REF);
  const drop = (from, to) => {
    assert.ok(text.includes(from), `control target present: ${from.slice(0, 40)}`);
    return text.replace(from, to);
  };
  // Drops where the try list comes from.
  assert.notDeepEqual(problems(drop("the \"To try\" list from `docs/state.md`", "a list")), []);
  // Merges the levels: /afk below Full no longer waits for the person.
  assert.notDeepEqual(problems(drop("Below Full it stops when the gate work runs out: steps 3 and 4 wait for the person.", "It keeps going.")), []);
  // Drops the auditor's prompt.
  assert.notDeepEqual(problems(drop("and audit pass <N>.", "and look around.")), []);
});
