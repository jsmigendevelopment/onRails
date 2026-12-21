// #3252 slice 4 (M1): after the main flow runs on the test site, a smoke run that failed reads step 3 for what to
// show. On aimain step 3 put the Pass line first, with its notify command, so a failed run read the whole "ready to
// try" branch before it reached Fail, and nothing said a failure skips it. The cut adds one stop line at the end of
// step 2: a failed step or check skips the Pass line and never says "ready to try". Every other line stays as it was,
// in the source and its host copy, so lean-task-qa-smoke.test.mjs (pass before fail, the exact Fail line) still holds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const SOURCE = ".agents/skills/qa/references/smoke.md";
const MIRROR = ".claude/skills/qa/references/smoke.md";
const bytes = (s) => Buffer.byteLength(s, "utf8");

// The source on aimain before this slice (28634f06), in UTF-8 bytes. Fail is its last line and comes after Pass, so a
// failed run with no cue to skip read all of it: the whole file is the fair baseline for this task.
const BASE_BYTES = 1140;
// sha256 of aimain's lines, sorted and joined by "\n": the cut may add the stop line, never edit, move or drop a line.
const BASE_LINES = "404b0215414a4d6d6a97e392234db744199a1860555baa676c90dd636c0b9cf8";

const STOP = '   - **Any failed step or check skips Pass:** go to Fail; never say "ready to try".';
const PASS = "3. Pass: tell the person \"ready to try\".";
const FAIL = "   Fail: open a bug issue with the steps, expected, actual, a screenshot, and the PR it came from.";

/** What a failed run reads: the top through the stop line, then the Fail line to the end. No stop line: all of it. */
function failRead(text) {
  const stop = text.indexOf(STOP);
  const fail = text.indexOf(FAIL);
  if (stop < 0 || fail < 0 || fail < stop) return text;
  return text.slice(0, stop + STOP.length + 1) + text.slice(fail);
}

// Realistic prompt: "The merge of #812 is on the test site. Run the smoke and report it." The checkout step fails.
// Each item the failed run still needs, in order: the test site only, the main flow and the issue's checks by ID, the
// replayable record that names the first failed step (with its screenshot step and the package link), the stop line,
// then the bug issue with its evidence and the originating PR.
const FAIL_PATH = [
  "1. Open the **test environment** (the URL is in `AGENTS.md`), never production.",
  "2. Run the main flow from `docs/vision.md`, plus the merged issue's `agent` checks, by hand as in `test-by-hand-as-the-user`. Report each by ID.",
  "`node .agents/skills/qa/scripts/showboat.mjs --plan <plan.json> --out ${TMPDIR:-/tmp}/showboat`",
  "stops at and names the first failed step",
  "redacts secrets and private paths",
  "`rodney screenshot <file>` or `shot-scraper`",
  "then an `image` step",
  "Link the package; `uvx showboat verify` replays it.",
  STOP.trim(),
  FAIL.trim(),
];
// What a failed run must never load or do: the passing demo and its FYI.
const PASS_ONLY = [PASS, "Lead with the issue's try line", "node .claude/hooks/notify.mjs --level fyi", "1–3 screenshots"];
// Nearby alternative: "Every step passed. Report it." The passing run reads past the stop line to the Pass line, with
// its try line, screenshots and FYI command, and Fail stays after it.
const PASS_PATH = [
  STOP.trim(),
  PASS,
  "Lead with the issue's try line (what to do, what they'll see), then what you tested and 1–3 screenshots, as an ℹ️ FYI:",
  '`node .claude/hooks/notify.mjs --level fyi --title "Ready to try: <issue title>" --message "<the try line>" --link <test URL>`',
  FAIL.trim(),
];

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

/** What a failed run would miss, or load for nothing, or a line the cut changed; empty when the route holds. */
function problems(text) {
  const out = [];
  const lines = text.split("\n");
  if (lines.filter((l) => l === STOP).length !== 1) out.push("the stop line is missing or repeated");
  if (linesKey(lines.filter((l) => l !== STOP)) !== BASE_LINES) out.push("a line was edited, added or dropped");
  const path = failRead(text);
  out.push(...inOrder(path, FAIL_PATH, "the failing route"));
  for (const p of PASS_ONLY) if (path.includes(p)) out.push(`the failing route loads "${p}"`);
  out.push(...inOrder(text, PASS_PATH, "the passing route"));
  return out;
}

test("AC-12-4: WHEN a merged change fails its test-site demo THEN the failure path preserves evidence and the originating PR and never reports a passing demo", () => {
  const text = read(SOURCE);
  assert.deepEqual(problems(text), []);
  const path = failRead(text);
  assert.notEqual(path, text, "a failed run skips the Pass line");
  // The stop line closes step 2, after the record that names the failed step, and before step 3.
  const stop = text.indexOf(STOP);
  assert.ok(text.indexOf("`uvx showboat verify` replays it.") < stop && stop < text.indexOf(PASS), "the stop line closes step 2");
  // The failure path never says the demo passed: "ready to try" appears only inside the stop line's ban.
  assert.equal(path.split('"ready to try"').length - 1, 1, 'the only "ready to try" on the failing route is the ban');
  assert.ok(!path.includes("Ready to try:"), "the failing route never sends the Ready to try FYI");
  // The evidence and the originating PR stay on the Fail line, word for word.
  for (const e of ["the steps", "expected", "actual", "a screenshot", "the PR it came from"]) assert.ok(path.includes(e), `the failing route keeps ${e}`);
  // Three steps, in order.
  assert.deepEqual([...text.matchAll(/^(\d)\. /gm)].map((m) => Number(m[1])), [1, 2, 3]);
});

test("AC-12-4 alternative: WHEN every step passes THEN the Pass line with its try line, screenshots and FYI stays, before Fail", () => {
  const text = read(SOURCE);
  assert.deepEqual(inOrder(text, PASS_PATH, "the passing route"), []);
  assert.ok(text.indexOf(PASS) < text.indexOf(FAIL), "pass comes before fail");
  assert.match(text, /^3\. Pass: tell the person "ready to try"\. Lead with the issue's try line/m);
});

test("AC-12-4 catches: a shorter path that drops a required choice or instruction, or differing host copies", () => {
  const text = read(SOURCE);
  const cuts = [
    ["no stop line", text.replace(`${STOP}\n`, "")],
    ["the stop line placed after the Pass line", text.replace(`${STOP}\n`, "").replace(`${FAIL}`, `${STOP}\n${FAIL}`)],
    ["the ban on ready to try dropped", text.replace('; never say "ready to try"', "")],
    ["the originating PR dropped", text.replace(", and the PR it came from", "")],
    ["the screenshot evidence dropped", text.replace(" a screenshot,", "")],
    ["the record's failed step dropped", text.replace("stops at and names the first failed step, ", "")],
    ["the package link dropped", text.replace("Link the package; ", "")],
    ["production allowed", text.replace(", never production", "")],
    ["a choice cut: the shot-scraper alternative", text.replace(" or `shot-scraper`", "")],
    ["the FYI command dropped", text.replace(/ `node \.claude\/hooks\/notify\.mjs[^`]*`/, "")],
  ];
  for (const [name, cut] of cuts) {
    assert.notEqual(cut, text, `${name}: the mutation applies`);
    assert.notDeepEqual(problems(cut), [], `${name} is caught`);
  }
  const mirror = read(MIRROR);
  assert.equal(mirror, text, "the .claude host copy matches the source");
  assert.notDeepEqual(problems(mirror.replace("go to Fail", "go to  Fail")), [], "a host copy that drifts by one space is caught");
});

test("AC-12-4 bytes: the failing route reads less than on aimain; the file grows by the stop line only; startup is not measured here", () => {
  const text = read(SOURCE);
  const fail = bytes(failRead(text));
  assert.ok(fail < BASE_BYTES, `a failed run reads ${fail} B, under aimain's ${BASE_BYTES} B`);
  // Each line costs its bytes plus its newline: the route loses the Pass line and gains the stop line.
  const line = (l) => bytes(l) + 1;
  const pass = text.split("\n").find((l) => l.startsWith(PASS));
  assert.equal(BASE_BYTES - fail, line(pass) - line(STOP), "the saving is the Pass line less the stop line");
  assert.equal(bytes(text) - BASE_BYTES, line(STOP), "the whole file grows only by the stop line");
  assert.equal(bytes(read(MIRROR)), bytes(text), "the host copy has the same size");
  // Startup is separate: the startup measure still runs on its own and never counts this reference.
  const out = spawnSync(process.execPath, ["scripts/lean/context-size.mjs", "--json"], { cwd: new URL("../..", import.meta.url), encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  assert.ok(Array.isArray(JSON.parse(out.stdout).targets));
  assert.ok(!out.stdout.includes("qa/references/smoke.md"), "smoke.md is not startup context");
});
