// #3252 slice 3 (M1): a before-merge QA run finds its acceptance walkthrough in qa's SKILL.md (the "Before merge" mode)
// and reads references/pre-merge.md down to "## Result comment". On aimain that route said twice that only the post needs
// "Result comment" (the "Which path" line and step 5), and the result format repeated the start-time command the route
// already gives before step 1. The cut drops the first repeat and points `<started>` back to the time kept before
// step 1. Every trusted input, action, outcome and piece of evidence stays on the route, in order, in every copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
const SOURCE = ".agents/skills/qa/references/pre-merge.md";
const COPIES = [".claude/skills/qa/references/pre-merge.md", "plugin/cli/kit/files/core/.agents/skills/qa/references/pre-merge.md",
  "plugin/cli/kit/files/core/.claude/skills/qa/references/pre-merge.md"];
const ENTRY = ".agents/skills/qa/SKILL.md";
const SPLIT = "## Result comment";

// The source on aimain before this slice (28634f06), in UTF-8 bytes: the whole file, the walkthrough (top down to
// "## Result comment") and the result format (that heading to the end).
const BASE_BYTES = 4729;
const BASE_WALK_BYTES = 3220;
const BASE_RESULT_BYTES = 1509;
const CUT_REPEAT = ' Only step 5, the post, needs "Result comment" at the end.';
const CUT_DATE = "`<started>` is your start in UTC: run `date -u +%Y-%m-%dT%H:%M:%SZ` before your first step and keep it.";
const STARTED = "`<started>` is your start in UTC, the time you kept before step 1.";

const walk = (text) => text.split(SPLIT)[0];
const result = (text) => (text.includes(SPLIT) ? SPLIT + text.split(SPLIT)[1] : "");

// Realistic prompt: "Use the qa skill on pull request #34: the coordinator's acceptance step, before merge. Its issue
// has one `agent` check, AC-34-2." What the route must still hold, in the order the reader meets it.
const TRUSTED_INPUTS = [
  "Before step 1, run `date -u +%Y-%m-%dT%H:%M:%SZ` and keep it",
  "Then walk steps 1 to 6 in order.",
  "piped to `node .agents/skills/ask/scripts/trust.mjs - --owner <owner> --json`",
  "`coordinate` saves it through `edit-data.mjs`, which adds the edit data `trust.mjs` needs.",
  "`<owner>` is from the checkout origin or a saved repository response.",
  "1. Pipe the saved pull request comments (saved through `edit-data.mjs`) as a JSON array to `trust.mjs - --owner <owner> --json`.",
  "open a preview link only from the owner or an approved account.",
];
const ACTION = [
  "No trusted preview? Check out the branch and run `AGENTS.md`'s dev command through the process registry (rule 15)",
  "`node .agents/skills/ask/scripts/machine.mjs port` prints one",
  "or says `wait` when none is free.",
  "Stop it in the step that took the last screenshot or ran the last check that needed it, not later",
  "run `procs.mjs stop worktrees --in <worktree>`. On Full, add `--yes`. Below Full, it lists first and stops nothing until the person says yes.",
  "2. Confirm the local gate ran every `auto` check on the head commit",
  "3. Click through every **`agent`** check yourself on desktop and phone sizes, the `test-by-hand-as-the-user` way",
  "Watch the browser console for errors.",
  "**Force the error and empty states**",
  "**Watch the load:**",
  "4. **Try to break access:**",
];
const OUTCOME = [
  "5. Post one comment.",
  "`node .agents/skills/qa/scripts/qa-result.mjs < runs.json`, never typed by hand (#2419)",
  "read it only now, when you post.",
  "6. **Another user's data was readable or deletable?** That's a critical security finding (`SKILL.md`, Rules).",
];
// Evidence the walkthrough collects for the post: the trusted gate comment, the hand-test table, the server stopped.
const EVIDENCE = [
  "(its trusted author's `Checks: pass @ <sha>` comment, `coordinate` step 6.1): each `AC-<issue>-<n>` is in a passing test's title.",
  "predictions first, every input moved, a table of expected and seen.",
  "A review isn't done while its server runs.",
];
// Smoke detail a before-merge route never loads (qa's smoke.md holds it).
const SMOKE_ONLY = ["uvx showboat verify", "showboat.mjs --plan", "Ready to try:", "test environment", "smoke.md"];
// The result format the post reads at step 5, unchanged but for the start time pointing back to step 1.
const RESULT_PATH = [
  '`{"sha": "<full head sha>", "checks": [{"id": "AC-12-3", "runs": ["fail", "pass"]}]}`',
  "`flaky` (a fail and a pass on the same head)",
  "Add `· <what you saw>` to each line that isn't a pass.",
  "`node .agents/skills/coordinate/scripts/board.mjs event review pr=<n> verdict=\"QA: pass @ <sha>\"`",
  "insights.mjs line job job=qa pr=<pr> sha=<sha> outcome=<pass|fail> model=<model> effort=<effort> tool=<tool> started=<started>`, pasted as printed",
  "else `unknown` with `model_from=<why>` added",
  STARTED,
  "Its last line is the run line people read (#129).",
  "add `send_back=infra` when the preview or the browser wouldn't run, else `send_back=checks`",
];

/** Each item missing from `text` or out of order, as a sentence; empty when it holds. */
function inOrder(text, items, what) {
  const out = [];
  let pos = -1;
  for (const item of items) {
    const i = text.indexOf(item, pos + 1);
    if (i < 0) out.push(`${what} ${text.includes(item) ? "has out of order" : "drops"} "${item}"`);
    else pos = i;
  }
  return out;
}

/** What a before-merge run would miss, or load for nothing; empty when the route holds. */
function problems(text) {
  const route = walk(text);
  const out = [];
  if (!text.includes(SPLIT)) out.push("the result heading is gone");
  // Trusted inputs come before any action, and every action before the outcome.
  out.push(...inOrder(route, [...TRUSTED_INPUTS, ...ACTION, ...OUTCOME], "the route"));
  for (const e of EVIDENCE) if (!route.includes(e)) out.push(`the route drops evidence "${e}"`);
  for (const s of SMOKE_ONLY) if (route.includes(s)) out.push(`the route loads smoke detail "${s}"`);
  if (route.includes(CUT_REPEAT.trim())) out.push("the route still repeats the result pointer");
  out.push(...inOrder(result(text), RESULT_PATH, "the result path"));
  if (result(text).includes("date -u")) out.push("the result path repeats the start-time command");
  // The six steps stay numbered in order.
  const steps = [...route.matchAll(/^(\d)\. /gm)].map((m) => Number(m[1]));
  if (steps.join() !== "1,2,3,4,5,6") out.push(`the steps are ${steps.join()}`);
  return out;
}

/** The mode a qa brief picks, and the reference it opens, from SKILL.md's Modes and References. */
function pick(entry, brief) {
  const mode = /\bsmoke\b/i.test(brief) ? "Smoke" : "Before merge";
  const line = entry.split("\n").find((l) => l.startsWith(`**${mode}**`)) ?? "";
  return { mode, opens: line.match(/open `([^`]+)`/)?.[1] };
}

test("AC-12-3: WHEN a PR has a manual acceptance check THEN the route preserves trusted inputs, action, outcome and evidence and keeps smoke separate", () => {
  const text = read(SOURCE);
  assert.deepEqual(problems(text), []);
  const entry = read(ENTRY);
  const brief = "Use the qa skill on pull request #34: the coordinator's acceptance step, before merge. Its issue has one `agent` check, AC-34-2.";
  assert.deepEqual(pick(entry, brief), { mode: "Before merge", opens: "references/pre-merge.md" });
  assert.match(entry, /^\| `references\/pre-merge\.md` \| A before-merge run: .* Never for a smoke run\. \|$/m, "the References row keeps smoke out");
  assert.ok(text.startsWith("# Before merge: the acceptance walkthrough\n\nThe coordinator's acceptance step. A smoke run never loads this file.\n"), "the title and smoke line stay");
  assert.ok(walk(text).trimEnd().endsWith("That's a critical security finding (`SKILL.md`, Rules)."), "the route ends at step 6");
});

test("AC-12-3 alternative: WHEN the brief is a smoke run THEN it opens smoke.md, never this walkthrough, and the post still reads the whole result format", () => {
  const entry = read(ENTRY);
  const smoke = pick(entry, "Use the qa skill to smoke test the test environment after the merge of #12.");
  assert.deepEqual(smoke, { mode: "Smoke", opens: "references/smoke.md" });
  assert.match(entry, /^\| `references\/smoke\.md` \| A smoke run: .* Never for a before-merge run\. \|$/m);
  const text = read(SOURCE);
  assert.deepEqual(inOrder(result(text), RESULT_PATH, "the result path"), []);
  // The start time the post needs is still taken before step 1, on the route the post's reader has already walked.
  assert.ok(walk(text).includes("run `date -u +%Y-%m-%dT%H:%M:%SZ` and keep it: the result needs your start."));
});

test("AC-12-3 catches: a shorter path that drops a required choice or instruction, or differing host copies", () => {
  const text = read(SOURCE);
  const cut = (from, to = "") => {
    assert.ok(text.includes(from), `control text is present: ${from}`);
    return text.replace(from, to);
  };
  const cuts = [
    ["the trusted preview rule", cut("; open a preview link only from the owner or an approved account", "")],
    ["the trusted issue input", cut(" piped to `node .agents/skills/ask/scripts/trust.mjs - --owner <owner> --json`", "")],
    ["the start time", cut("Before step 1, run `date -u +%Y-%m-%dT%H:%M:%SZ` and keep it: the result needs your start. ", "")],
    ["the manual check action", cut("Click through every **`agent`** check yourself", "Look at the checks")],
    ["phone size", cut("on desktop and phone sizes", "on desktop")],
    ["the `wait` choice", cut(", or says `wait` when none is free", "")],
    ["the worktree choice below Full", cut(" Below Full, it lists first and stops nothing until the person says yes.", "")],
    ["the hand-test table", cut(" a table of expected and seen.", ".")],
    ["the gate evidence", cut("each `AC-<issue>-<n>` is in a passing test's title", "the checks passed")],
    ["the result command", cut("`node .agents/skills/qa/scripts/qa-result.mjs < runs.json`", "`qa-result.mjs`")],
    ["the escalation", cut(" That's a critical security finding (`SKILL.md`, Rules).", "")],
    ["the repeat put back", cut(" Then walk steps 1 to 6 in order.", ` Then walk steps 1 to 6 in order.${CUT_REPEAT}`)],
    ["smoke detail on the route", cut("4. **Try to break access:**", "4. Run `uvx showboat verify`. **Try to break access:**")],
    ["the start time dropped from the result", cut(` ${STARTED}`, "")],
    ["the date command back in the result", cut(STARTED, CUT_DATE)],
    ["a step out of order", cut("4. **Try to break access:**", "- **Try to break access:**")],
  ];
  for (const [name, mutated] of cuts) assert.notDeepEqual(problems(mutated), [], `${name} is caught`);
  for (const copy of COPIES) assert.equal(read(copy), text, `${copy} matches the source`);
  assert.notDeepEqual(problems(text.replace("in order.", "in  order.")), [], "a copy that drifts by one space is caught");
});

test("AC-12-3 bytes: the before-merge route reads less than on aimain; task savings are reported apart from startup", () => {
  const text = read(SOURCE);
  const route = bytes(walk(text));
  assert.ok(route < BASE_WALK_BYTES, `the walkthrough reads ${route} B, under aimain's ${BASE_WALK_BYTES} B`);
  assert.equal(BASE_WALK_BYTES - route, bytes(CUT_REPEAT), "the route saves exactly the repeated pointer");
  const post = bytes(result(text));
  assert.equal(BASE_RESULT_BYTES - post, bytes(CUT_DATE) - bytes(STARTED), "the post saves the repeated start-time command");
  assert.equal(BASE_BYTES - bytes(text), bytes(CUT_REPEAT) + bytes(CUT_DATE) - bytes(STARTED), "nothing else changed size");
  for (const copy of COPIES) assert.equal(bytes(read(copy)), bytes(text), `${copy} has the same size`);
  // Startup is separate: the startup measure still runs on its own and never counts this reference.
  const out = spawnSync(process.execPath, ["scripts/lean/context-size.mjs", "--json"], { cwd: new URL("../..", import.meta.url), encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  assert.ok(Array.isArray(JSON.parse(out.stdout).targets));
  assert.ok(!out.stdout.includes("qa/references/pre-merge.md"), "pre-merge.md is not startup context");
});
