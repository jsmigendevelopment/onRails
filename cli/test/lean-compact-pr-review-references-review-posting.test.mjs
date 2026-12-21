// #3252 slice 2 (M1): a reviewer preparing an approval with no findings reads review-posting.md down to the end of the
// posting check and stops ("Which path"). On aimain that clean route still carried two clauses only a draft with a
// finding can use: the `note` on a `fail` or `unknown` AC (a non-pass AC blocks the approval and needs a must fix,
// acceptance-evidence.md) and "List an upheld finding again with the same `id`" (an upheld ruling puts a finding in
// this round). The cut moves both, with the same meaning, into the findings path, next to the sentence that already
// ties `acs` and `rulings` to `findings`. Every other line stays as it was, in the source and its host copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const SOURCE = ".agents/skills/pr-review/references/review-posting.md";
const MIRROR = ".claude/skills/pr-review/references/review-posting.md";
const bytes = (s) => Buffer.byteLength(s, "utf8");
const SPLIT = "## Findings path";

// The source on aimain before this slice (28634f06), in UTF-8 bytes: the whole file, and the clean route (everything
// above "## Findings path", which "Which path" says a review with no findings reads, and no more).
const BASE_BYTES = 5133;
const BASE_CLEAN_BYTES = 2436;
// The two clauses that left the clean route, as they read on aimain.
const OLD_NOTE = " a `note` saying why on a `fail` or `unknown`,";
const OLD_UPHELD = " List an upheld finding again with the same `id`.";
// Where they live now: the findings path, after the line that keeps `acs` and `rulings` ahead of `findings`.
const MOVED = " An `acs` entry with `result` `fail` or `unknown` adds a `note` saying why, and an `upheld` ruling lists its finding again with the same id.";

const cleanRoute = (text) => text.split(SPLIT)[0];
const findingsRoute = (text) => text; // a review with any finding reads on through the whole file

// Realistic prompt: "Round 2 on PR #512, normal lane. AC-512-1 and AC-512-2 pass at the head and the round-1 must fix
// is resolved by a later commit. Post the approval." Each item that approval still needs, in reading order: the stop
// rule, the plain-Markdown and fence rules, the empty findings block, the `acs` array with the full head per entry, the
// round-2 rulings with every choice, the clean first line on the full head, the zero counts and the posting check.
const CLEAN_PATH = [
  "No findings: stop after the posting check.",
  "Reviews are plain Markdown with no raw HTML",
  "Start every code fence at column 0, outside lists and quotes.",
  "exactly one top-level fenced block with the info string `findings`, holding a JSON array (`[]` for an approval with no findings)",
  "Two more fenced JSON arrays go before `findings` (#2419):",
  "- **`acs`**, one entry per acceptance check: `id`, `type` (`auto` or `agent`), `result` (`pass`, `fail` or `unknown`), `head` (the full head sha),",
  "for an `auto` AC the booleans `ran`, `rejects_wrong`, `positive_control` and `independent_expected`.",
  "`[]` only for a `no-issue` pull request.",
  "- **`rulings`**, from round 2, before any new finding: one entry per open must fix from earlier rounds, `id`, `ruling` (`upheld`, `resolved` with the fixing commit's full `sha`, or `withdrawn`) and `reason`.",
  "`Code review: approve @ <full head sha>`",
  "Every `acs` entry is a `pass` at that head, `findings` is `[]`",
  "with `outcome` and `verdict` `pass`, `must` and `nice` 0, and no `categories`.",
  "Save the whole draft, footer included, to `verdict.md` and run:",
  "node .agents/skills/pr-review/scripts/check-review.mjs --sha <full head sha> --pr <n> < verdict.md",
  "Always add `--diff <file>`, from `git diff origin/main...<head> > <file>`",
  "`Authorized by:` line or a `weakened-test` must fix",
  "From round 2 also add `--prior <comments.json> --owner <owner login>`",
  "the draft must rule on every open earlier finding.",
  "Post the draft only after the check exits 0.",
];
// Nearby alternative: "Round 2 on PR #512. AC-512-2 is `unknown` (the e2e run hit a quota stop) and the round-1 must
// fix still stands. Post the verdict." That draft has findings, so it reads on and still needs the moved rules, the
// findings keys and the counts, in order, after the shared part.
const FINDINGS_PATH = [
  ...CLEAN_PATH,
  SPLIT,
  "has these keys and no others:",
  "- `id`: `<first 7 characters of the head that first raised it>-<number>`, kept in every later round.",
  "The footer's `must` counts every `must fix` and `mandatory stop`; `nice` counts the rest.",
  "The `acs` and `rulings` blocks above still go before `findings`.",
  MOVED.trim(),
  "Code review: request changes @ ",
];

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

/** What an approval would miss or load for nothing, or what a review with findings would miss; empty when both hold. */
function problems(text) {
  const out = [];
  const clean = cleanRoute(text);
  if (clean === text) out.push("the findings path heading is gone, so the clean route never stops");
  out.push(...inOrder(clean, CLEAN_PATH, "the clean route"));
  for (const gone of [OLD_NOTE.trim(), OLD_UPHELD.trim(), "adds a `note` saying why"]) {
    if (clean.includes(gone)) out.push(`the clean route still loads "${gone}"`);
  }
  out.push(...inOrder(findingsRoute(text), FINDINGS_PATH, "the findings route"));
  if (text.split(MOVED).length !== 2) out.push("the moved rules are missing or repeated");
  return out;
}

test("AC-12-2: WHEN a review has no findings THEN the clean route retains full head, acceptance array, required rulings and empty findings", () => {
  const text = read(SOURCE);
  assert.deepEqual(problems(text), []);
  const clean = cleanRoute(text);
  assert.ok(clean.length < text.length, "an approval stops before the findings path");
  // Full head: the first line and every `acs` entry name the full head sha, and the posting check runs on it.
  assert.match(clean, /The first line names the exact head you checked: `Code review: approve @ <full head sha>`/);
  assert.match(clean, /`head` \(the full head sha\)/);
  assert.match(clean, /check-review\.mjs --sha <full head sha>/);
  // Acceptance array: every field and every result choice stays, with the booleans for an `auto` AC.
  for (const field of ["`id`", "`type`", "`result`", "`head`", "`ran`", "`rejects_wrong`", "`positive_control`", "`independent_expected`"]) {
    assert.ok(clean.includes(field), `the clean route keeps the acs field ${field}`);
  }
  // Required rulings: all three choices and the resolved commit's full sha, before any new finding.
  assert.match(clean, /`ruling` \(`upheld`, `resolved` with the fixing commit's full `sha`, or `withdrawn`\) and `reason`\./);
  // Empty findings: one findings block, `[]` on an approval.
  assert.match(clean, /Every `acs` entry is a `pass` at that head, `findings` is `\[\]`/);
  assert.equal(clean.includes("````md"), false, "the clean route holds no request-changes example");
});

test("AC-12-2 alternative: WHEN the review has a finding THEN it reads on and keeps the note, the upheld finding and every findings rule", () => {
  const text = read(SOURCE);
  assert.deepEqual(inOrder(findingsRoute(text), FINDINGS_PATH, "the findings route"), []);
  const findings = text.split(SPLIT)[1];
  // The moved rules sit in the findings path, ahead of the worked example that shows a request-changes draft.
  assert.ok(findings.includes(MOVED.trim()), "the findings path holds the note and upheld rules");
  assert.ok(findings.indexOf(MOVED.trim()) < findings.indexOf("````md"), "the rules come before the example");
  // "Which path" still sends any finding here, and the example still puts `acs` before `findings`.
  assert.match(text, /Any finding: read on through the findings path\./);
  const example = findings.split("````md")[1];
  assert.ok(example.indexOf("```acs") < example.indexOf("```findings"));
});

test("AC-12-2 catches: a shorter path that drops a required choice or instruction, or differing host copies", () => {
  const text = read(SOURCE);
  const cuts = [
    ["the moved rules put back on the clean route", text.replace(MOVED, "").replace("`head` (the full head sha), and", `\`head\` (the full head sha),${OLD_NOTE} and`)],
    ["the note rule dropped", text.replace(MOVED, " An `upheld` ruling lists its finding again with the same id.")],
    ["the upheld rule dropped", text.replace(MOVED, " An `acs` entry with `result` `fail` or `unknown` adds a `note` saying why.")],
    ["the head left the approval line", text.replace("`Code review: approve @ <full head sha>`", "`Code review: approve`")],
    ["the acs head dropped", text.replace(" `head` (the full head sha),", "")],
    ["a ruling choice cut: withdrawn", text.replace(", or `withdrawn`)", ")")],
    ["the resolved sha dropped", text.replace("`resolved` with the fixing commit's full `sha`", "`resolved`")],
    ["the empty findings rule dropped", text.replace(", `findings` is `[]`", "")],
    ["an acs result choice cut: unknown", text.replace("(`pass`, `fail` or `unknown`)", "(`pass` or `fail`)")],
    ["the prior check dropped", text.replace(/ From round 2 also add `--prior[^.]*\./, "")],
    ["the findings path heading removed", text.replace(SPLIT, "## Findings")],
  ];
  for (const [name, cut] of cuts) {
    assert.notEqual(cut, text, `${name}: the mutation applies`);
    assert.notDeepEqual(problems(cut), [], `${name} is caught`);
  }
  const mirror = read(MIRROR);
  assert.equal(mirror, text, "the .claude host copy matches the source");
  assert.notDeepEqual(problems(mirror.replace("from round 2, before", "from round 2,  before")), [], "a host copy that drifts by one space is caught");
});

test("AC-12-2 bytes: the clean route reads less than on aimain; the file grows by the moved wording only; startup is not measured here", () => {
  const text = read(SOURCE);
  const clean = bytes(cleanRoute(text));
  assert.ok(clean < BASE_CLEAN_BYTES, `an approval reads ${clean} B, under aimain's ${BASE_CLEAN_BYTES} B (whole file ${BASE_BYTES} B)`);
  assert.equal(BASE_CLEAN_BYTES - clean, bytes(OLD_NOTE) + bytes(OLD_UPHELD), "the saving is exactly the two clauses that left the clean route");
  assert.equal(bytes(text) - BASE_BYTES, bytes(MOVED) - bytes(OLD_NOTE) - bytes(OLD_UPHELD), "the whole file grows only by the moved sentence's extra words");
  assert.equal(bytes(read(MIRROR)), bytes(text), "the host copy has the same size");
  // Startup is separate: the startup measure still runs on its own and never counts this reference.
  const out = spawnSync(process.execPath, ["scripts/lean/context-size.mjs", "--json"], { cwd: new URL("../..", import.meta.url), encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  assert.ok(Array.isArray(JSON.parse(out.stdout).targets));
  assert.ok(!out.stdout.includes("pr-review/references/review-posting.md"), "review-posting.md is not startup context");
});
