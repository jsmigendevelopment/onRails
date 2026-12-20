import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3089 slice 3: retro/references/write-up.md, read at step 6 once every finding has its action. The writer holds the
// report and looks for where the paired numbers go: the companion file the template's `**Numbers:**` line names, the
// gather command to rerun, and who hands off where. A shorter read must keep each of those, the failed-rerun branch
// and the step 7 hand-off for `/back` only.
const SOURCE = ".agents/skills/retro/references/write-up.md";
const COPY = ".claude/skills/retro/references/write-up.md";
const SKILL = ".agents/skills/retro/SKILL.md";
const TEMPLATE = ".agents/skills/retro/templates/retro.md";
const GATHER = ".agents/skills/retro/scripts/retro-gather.mjs";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// The whole file on 42d8d9313 (and on aimain 0ba577c5), which every caller read whole.
const BEFORE_BYTES = 1016;

const text = read(SOURCE);
const skill = read(SKILL);
const steps = skill.split(/^## Steps\n/m)[1].split(/^## /m)[0].split(/\n(?=\d+\. \*\*)/);
const step = (n) => steps.find((s) => s.startsWith(`${n}. **`)) ?? "";
const item = (label) => text.split("\n").find((l) => l.includes(`**${label}.**`)) ?? "";
const doneWhen = text.split("\n").find((l) => l.startsWith("**Done when**")) ?? "";

test("AC-1913193-1: WHEN all findings have actions and the writer has the report THEN the named companion file, matching gather command and handoff requirements are clear", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  // Step 6 sends the writer here, and the reference says when: actions and verdicts set first.
  assert.match(step(6), /^6\. \*\*Write it down\.\*\* Once the actions are set, follow `references\/write-up\.md`/);
  assert.match(text, /at step 6, once each finding has its action \(step 4\) and each carried action its verdict \(step 5\)\./);
  // The retro itself: the template, copied to its destination.
  assert.match(item("The retro"), /Copy `\.agents\/skills\/retro\/templates\/retro\.md` to `docs\/retros\/<date>-<scope>\.md` and fill it in\./);
  // The paired numbers: the step 2 gather command again, with --json, to the file the template's Numbers line names.
  const numbers = item("The paired numbers");
  assert.ok(numbers.includes("the same step 2 command with `--json`, to `docs/retros/<date>-<scope>.json`"), "rerun and destination");
  assert.ok(numbers.includes("the template's `**Numbers:**` line"), "the companion file is the one the template names");
  assert.match(read(TEMPLATE), /\*\*Numbers:\*\* `<date>-<scope>\.json`/, "the template names that same file");
  assert.match(step(2), /node \.agents\/skills\/retro\/scripts\/retro-gather\.mjs --scope <name>/, "step 2 holds the gather command");
  assert.match(read(GATHER), /\[--json\]/, "the gatherer takes --json");
  // State line and pull request.
  assert.ok(item("The state line").includes("Add one line under \"Retro\" in `docs/state.md`: the date, the scope and each finding's link."));
  assert.ok(item("The pull request").includes("A background sub-agent commits and opens the pull request (rule 17); don't wait for it."));
  // Hand-off: /back goes on to step 7, which only /back runs.
  assert.match(item("Hand off"), /If `\/back` called this skill, go on to step 7\. Any other caller skips it\./);
  assert.match(step(7), /Only when `\/back` calls this skill/);
  assert.match(doneWhen, /both files exist, or the failed rerun is reported, and every finding in the retro has a link \(an issue number or "draft for the kit", Routing\)\.$/);
  // Order: retro, numbers, state, pull request, hand-off, then the done line.
  const order = ["The retro", "The paired numbers", "The state line", "The pull request", "Hand off"].map((l) => text.indexOf(`**${l}.**`));
  assert.deepEqual([...order].sort((a, b) => a - b), order, "the five items stay in order");
  assert.ok(order.every((i) => i >= 0) && text.indexOf(doneWhen) > order.at(-1), "every item, then Done when");
});

test("AC-1913193-1: WHEN the --json rerun fails THEN the alternate route reports it once and still hands off", () => {
  assert.ok(item("The paired numbers").endsWith("It exits non-zero? Report its error in one line and go on."), "the failure report");
  assert.ok(item("Hand off").endsWith("A failed rerun hands off here too, once."), "a failed rerun still hands off, once");
  assert.ok(doneWhen.includes("or the failed rerun is reported"), "a reported failure completes the step");
  assert.ok(step(6).includes("The `--json` rerun exits non-zero? Report its error in one line and go on: if `/back` called this skill, still go to step 7 once."));
});

test("AC-1913193-2 support: WHEN replaying either route THEN it reads fewer UTF-8 bytes than before", () => {
  // Both routes read step 6 (unchanged) and the whole reference; the template is read at item 1 either way.
  const head = bytes(step(6)) + bytes(text);
  const base = bytes(step(6)) + BEFORE_BYTES;
  assert.ok(bytes(text) < BEFORE_BYTES, `write-up.md is ${bytes(text)} B, under ${BEFORE_BYTES} B`);
  assert.ok(head < base, `the route reads ${head} B, under ${base} B`);
});
