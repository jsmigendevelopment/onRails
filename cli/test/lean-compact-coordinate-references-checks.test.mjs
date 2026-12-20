// #3252 slice 1 (M1): a coordinator whose pull request fails its first check (loop step 6.1) reads step 6.1 and the
// fix round, not the review detail. On aimain the two risky-lane review rules sat above 6.1, so every failing head read
// them, and nothing said a `Checks: fail` skips 6.2 to 6.5. The cut moves those two rules, unchanged, to just before
// 6.2 (their own text says they apply "even if step 6.1 raised the lane", so after it) and adds one stop line at the
// end of 6.1. Every other line stays as it was, in the source and its host copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const SOURCE = ".agents/skills/coordinate/references/checks.md";
const MIRROR = ".claude/skills/coordinate/references/checks.md";
const bytes = (s) => Buffer.byteLength(s, "utf8");

// The source on aimain before this slice (1f6a2cdf), in UTF-8 bytes: the whole file, and what a failing head needed
// from it even when skipping 6.2 to 6.5 (top through 6.1, then the fix round). With no stop line, a reader had no
// cue to skip, so the real cost was the whole file; the smaller figure is the fair baseline.
const BASE_BYTES = 28851;
const BASE_FAIL_BYTES = 26273;
// sha256 of aimain's lines, sorted and joined by "\n": the cut may move lines and add the stop line, never edit one.
const BASE_LINES = "0f20181b62f5c5625d26b5bf47be167817765f8f715a9510892c4eaf01c90302";

const STOP = "      - **A `Checks: fail` ends step 6 for this head.** Skip the risky-lane rules and 6.2 to 6.5 below, and go to the fix round (\"A failure sends the findings back\").";
const FIX_ROUND = "   A failure sends the findings back to a fresh builder.";

/** What a failing head reads: the top through the stop line, then the fix round to the end. No stop line: all of it. */
function failRead(text) {
  const stop = text.indexOf(STOP);
  const fix = text.indexOf(FIX_ROUND);
  if (stop < 0 || fix < 0 || fix < stop) return text;
  return text.slice(0, stop + STOP.length + 1) + text.slice(fix);
}

// Realistic prompt: "PR 512's head failed `pnpm check` in the gate. Finish step 6 for it." Each item the failing head
// still needs, in the order the reader meets it: the stop rule, every check before the failure with its own stop, the
// evidence (record, status, `Checks: fail` comment), the cleanup, then the send-back with its dispute check and cap.
const FAIL_PATH = [
  "6. **Check each pull request, in order. Stop at the first failure.**",
  "`node .agents/skills/coordinate/scripts/missing-records.mjs <n> --repo <owner>/<repo> --sha <sha>`",
  "`node .agents/skills/coordinate/scripts/own-branch.mjs <n> --repo <owner>/<repo>`",
  "Exit 1, on every level: never check out or run its code. The pull request leaves step 6 here",
  "**`GATE STOPPED <sha> <reason>`, exit 3**",
  "**`GATE NOT QUIET <sha> machine not quiet:",
  "**Size first**, before the clone, the checks and any review",
  "Exit 1: no clone, no checks, no review and no `qa`: send it back.",
  "Anything else: stop, and post `Checks: fail @ <sha>` (6.1.5) with the reason.",
  "In it, run the install and `check` from \"Commands that work here\" in `AGENTS.md`, then `test:e2e` if the project has it.",
  "One main has and the head dropped is `Checks: fail`",
  "`node .agents/skills/coordinate/scripts/gate.mjs <sha>`",
  "**No working fence:**",
  "`node .agents/skills/coordinate/scripts/pr-rules.mjs <n> --repo <owner>/<repo> --head <sha>`",
  "`pr-rules.mjs` exit 1 is `Checks: fail`",
  "`node .agents/skills/coordinate/scripts/evidence.mjs verify <n> --repo <owner>/<repo> --sha <sha>`",
  "Exit 1: post `Checks: fail @ <sha>` with the lines it names",
  "`node .agents/skills/coordinate/scripts/evidence.mjs mismatch --gate <record> --sha <sha>`",
  "**Time each command**",
  "Any other failure goes back to the builder.",
  "`--state failure --description \"<red command> failed\" --record <record>`",
  "Its first line is `Checks: pass @ <sha>` or `Checks: fail @ <sha>`.",
  "Remove both folders: `rm -rf <dir> <home>`.",
  "Merge only on a `Checks: pass @ <sha>` comment for the exact head.",
  "**Workflows never count.**",
  STOP.trim(),
  FIX_ROUND.trim(),
  "`node .agents/skills/coordinate/scripts/dispute.mjs --owner <owner login> < <file>`",
  "`\"next\": \"adjudicate\"`",
  "**After two rejected rounds on one issue (three at complexity 6–7), it hits the review cap.**",
  "**Below Full,** the cap is a ⏳ decision",
  "**On Full,** the cap never stops the issue",
];
// Review detail a failing head never needs: it starts only after a `Checks: pass`.
const REVIEW_ONLY = [
  "**Before reviewing a risky-lane PR:**",
  "**Before acting on any risky-lane verdict:**",
  "2. **Code review.**",
  "3. **Acceptance** (normal and risky lanes)",
  "4. **Security review** (risky lane only)",
  "5. **Human gate:**",
];
// Nearby alternative: "PR 512's head passed. Go on." After 6.1 the passing head meets, in order, the two risky-lane
// rules, the review, acceptance, security and human gate, then the same fix round for a later failure.
const PASS_PATH = [STOP.trim(), ...REVIEW_ONLY, FIX_ROUND.trim()];

const linesKey = (lines) => createHash("sha256").update([...lines].sort().join("\n")).digest("hex");

/** Each item missing from `path` or out of order, as a sentence; empty when the path holds. */
function inOrder(path, items, what) {
  const out = [];
  let pos = -1;
  for (const item of items) {
    const i = path.indexOf(item, pos + 1);
    if (i < 0) out.push(`${what} ${path.includes(item) ? "has out of order" : "drops"} "${item}"`);
    else pos = i;
  }
  return out;
}

/** What a failing head would miss, or load for nothing, or a rule the cut changed; empty when the route holds. */
function problems(text) {
  const out = [];
  const lines = text.split("\n");
  if (lines.filter((l) => l === STOP).length !== 1) out.push("the stop line is missing or repeated");
  if (linesKey(lines.filter((l) => l !== STOP)) !== BASE_LINES) out.push("a line was edited, added or dropped, not only moved");
  const path = failRead(text);
  out.push(...inOrder(path, FAIL_PATH, "the failing route"));
  for (const r of REVIEW_ONLY) if (path.includes(r)) out.push(`the failing route loads "${r}"`);
  out.push(...inOrder(text, PASS_PATH, "the passing route"));
  return out;
}

test("AC-12-1: WHEN the initial check fails THEN the required evidence and stop order are complete before optional later stages", () => {
  const text = read(SOURCE);
  assert.deepEqual(problems(text), []);
  const path = failRead(text);
  assert.notEqual(path, text, "a failing head stops before the review detail");
  // The stop line closes 6.1: it follows the last 6.1 bullet and comes before every review stage.
  const stop = text.indexOf(STOP);
  assert.ok(text.indexOf("**Workflows never count.**") < stop, "the stop line closes 6.1");
  for (const r of REVIEW_ONLY) assert.ok(text.indexOf(r) > stop, `${r} comes after the stop line`);
  // The six numbered sub-steps of 6.1 and the five stages of step 6 stay, in order.
  assert.deepEqual([...path.matchAll(/^ {6}(\d)\. /gm)].map((m) => Number(m[1])), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual([...text.matchAll(/^ {3}(\d)\. \*\*/gm)].map((m) => Number(m[1])), [1, 2, 3, 4, 5]);
});

test("AC-12-1 alternative: WHEN the initial check passes THEN the risky-lane rules, every later stage and the fix round stay, in order", () => {
  const text = read(SOURCE);
  assert.deepEqual(inOrder(text, PASS_PATH, "the passing route"), []);
  // The two risky-lane rules sit together, right before the review that needs them, and keep their full text.
  const reviewing = text.indexOf("   - **Before reviewing a risky-lane PR:**");
  const verdict = text.indexOf("   - **Before acting on any risky-lane verdict:**");
  assert.ok(reviewing > text.indexOf(STOP) && verdict > reviewing && text.indexOf("   2. **Code review.**") > verdict);
  assert.match(text, /^ {3}- \*\*Before reviewing a risky-lane PR:\*\* require the threat list and the builder's self-attack results for that list and this head, even if step 6\.1 raised the lane\./m);
  assert.match(text, /^ {3}- \*\*Before acting on any risky-lane verdict:\*\* .*Do not merge while a filing fails\.$/m);
  // A head the gate never reaches keeps its own exits ahead of the stop line: not the loop's own, stopped, not quiet.
  const path = failRead(text);
  for (const exit of ["Label it `needs-human` and send one ⏳ decision through `ask`", "Start nothing, merge nothing, post no `Checks:` line", "run the gate again next sweep"]) {
    assert.ok(path.includes(exit), `the failing route keeps "${exit}"`);
  }
});

test("AC-12-1 catches: a shorter path that drops a required choice or instruction, or differing host copies", () => {
  const text = read(SOURCE);
  const lines = text.split("\n");
  const risky = lines.filter((l) => l.startsWith("   - **Before reviewing a risky-lane PR:**") || l.startsWith("   - **Before acting on any risky-lane verdict:**"));
  const back = lines.filter((l) => !risky.includes(l));
  back.splice(back.indexOf("6. **Check each pull request, in order. Stop at the first failure.**") + 1, 0, ...risky);
  const cuts = [
    ["no stop line", text.replace(`${STOP}\n`, "")],
    ["the risky-lane rules moved back above 6.1", back.join("\n")],
    ["the stop line placed after the review", text.replace(`${STOP}\n`, "").replace("   3. **Acceptance**", `${STOP}\n   3. **Acceptance**`)],
    ["the cleanup dropped", text.replace(" Remove both folders: `rm -rf <dir> <home>`.", "")],
    ["the dispute check dropped", text.replace(" and run `node .agents/skills/coordinate/scripts/dispute.mjs --owner <owner login> < <file>` (#2419)", "")],
    ["the fail comment's first line dropped", text.replace(" Its first line is `Checks: pass @ <sha>` or `Checks: fail @ <sha>`.", "")],
    ["the stop rule reworded", text.replace("Stop at the first failure.", "Stop on failure.")],
    ["a choice cut: the unfenced fallback", text.replace(/^ {9}- \*\*No working fence:\*\*.*\n/m, "")],
    ["size checked after the clone", text.replace(/^( {9}- \*\*Size first\*\*.*\n)([\s\S]*?)(^ {6}3\. )/m, "$2$1$3")],
  ];
  for (const [name, cut] of cuts) {
    assert.notEqual(cut, text, `${name}: the mutation applies`);
    assert.notDeepEqual(problems(cut), [], `${name} is caught`);
  }
  const mirror = read(MIRROR);
  assert.equal(mirror, text, "the .claude host copy matches the source");
  assert.notDeepEqual(problems(mirror.replace("in order. Stop", "in order.  Stop")), [], "a host copy that drifts by one space is caught");
});

test("AC-12-1 bytes: the failing route reads less than on aimain; the file grows by the stop line only; startup is not measured here", () => {
  const text = read(SOURCE);
  const fail = bytes(failRead(text));
  assert.ok(fail < BASE_FAIL_BYTES, `a failing head reads ${fail} B, under aimain's ${BASE_FAIL_BYTES} B (whole file ${BASE_BYTES} B)`);
  // Each line costs its bytes plus its newline: the route loses the two risky-lane rules and gains the stop line.
  const line = (l) => bytes(l) + 1;
  const risky = text.split("\n").filter((l) => /^ {3}- \*\*Before (reviewing a risky-lane PR|acting on any risky-lane verdict):\*\*/.test(l));
  assert.equal(risky.length, 2);
  assert.equal(BASE_FAIL_BYTES - fail, line(risky[0]) + line(risky[1]) - line(STOP), "the saving is the two risky-lane rules less the stop line");
  assert.equal(bytes(text) - BASE_BYTES, bytes(STOP) + 1, "the whole file grows only by the stop line");
  assert.equal(bytes(read(MIRROR)), bytes(text), "the host copy has the same size");
  // Startup is separate: the startup measure still runs on its own and never counts this reference.
  const out = spawnSync(process.execPath, ["scripts/lean/context-size.mjs", "--json"], { cwd: new URL("../..", import.meta.url), encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  assert.ok(Array.isArray(JSON.parse(out.stdout).targets));
  assert.ok(!out.stdout.includes("coordinate/references/checks.md"), "checks.md is not startup context");
});
