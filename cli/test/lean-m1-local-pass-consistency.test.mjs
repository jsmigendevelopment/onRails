// #3981 slice 2: scripts/lean/examples/lean-m1-local-pass-consistency.md is the shorter return route into the live
// consistency guide. It must locate every check, the shared rules, the done line and the report, and cost fewer
// UTF-8 bytes than rereading the guide. Reads the live guide and its mirror, writes nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SOURCE = ".agents/skills/issues/references/consistency.md";
const MIRROR = ".claude/skills/issues/references/consistency.md";
const EXAMPLE = "scripts/lean/examples/lean-m1-local-pass-consistency.md";
const text = (path) => readFileSync(ROOT + path, "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
const count = (hay, needle) => hay.split(needle).length - 1;

/** Each `find:` locator, with the check number when its line opens with one. Double-backtick spans hold backticks. */
function locators(example) {
  const out = [];
  for (const line of example.split("\n")) {
    const check = /^- (\d+) /.exec(line)?.[1];
    for (const m of line.matchAll(/find: (?:`` (.+?) ``|`([^`]+)`)/g)) out.push({ check: check ? Number(check) : null, text: m[1] ?? m[2] });
  }
  return out;
}

/** The guide's numbered checks: `N. **...` at the start of a line, in order. */
const guideChecks = (guide) => [...guide.matchAll(/^(\d+)\. \*\*/gm)].map((m) => Number(m[1]));

/** The paragraph a locator lands in: from the start of its line to the next blank line or numbered check. */
function passage(guide, needle) {
  const at = guide.indexOf(needle);
  const start = guide.lastIndexOf("\n", at) + 1;
  const rest = guide.slice(at);
  const end = rest.search(/\n(?:\n|\d+\. \*\*)/);
  return guide.slice(start, end < 0 ? guide.length : at + end);
}

const report = (body) => /## Report[\s\S]*?(```text\n[\s\S]*?\n```)/.exec(body)?.[1];

/** Follow the example's report rules for a set of findings: every finding gets its own numbered line. */
function fileReport(example, { pass, date, issues, findings }) {
  const template = report(example).split("\n").slice(1, -1);
  const [head, , , item] = template;
  const lines = [
    head.replace("<N>", pass).replace("<date>", date).replace("<k>", issues),
    `Clean: ${findings.length ? "no" : "yes"}`,
    "",
    ...findings.map((f, i) => item.replace(/^1\./, `${i + 1}.`).replace("<check number>", f.check).replace(/<what's wrong.*?> → <.*>$/, `${f.what} → ${f.goes}`)),
  ];
  return lines;
}

/** Every check number the guide has, each reached by a locator that lands in that check's own item. */
function missingChecks(guide, example) {
  const reached = new Set(locators(example).filter((l) => l.check !== null && guide.includes(l.text)
    && passage(guide, l.text).startsWith(`${l.check}. `)).map((l) => l.check));
  return guideChecks(guide).filter((n) => !reached.has(n));
}

test("the live guide and its mirror agree byte for byte and keep every check, command and section", () => {
  const guide = text(SOURCE);
  assert.equal(text(MIRROR), guide);
  assert.deepEqual(guideChecks(guide), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  for (const heading of ["## Read", "## Check", "## Report", "## Public drafts"]) assert.ok(guide.includes(`\n${heading}\n`), heading);
  for (const script of ["edit-data.mjs", "trust.mjs", "check-issue-readiness.mjs", "check-plan.mjs", "check-issue-size.mjs", "check-gate-acs.mjs", "check-filing.mjs"]) {
    assert.ok(guide.includes(script), script);
  }
});

test("every locator in the example appears exactly once in the live guide", () => {
  const guide = text(SOURCE);
  const found = locators(text(EXAMPLE));
  assert.ok(found.length >= 18, `only ${found.length} locators`);
  for (const l of found) assert.equal(count(guide, l.text), 1, `"${l.text}" is not unique in the guide`);
});

test("AC-12211139012-2: a missing screen and a dependency cycle both go in the read-only report, and every check and report field stays reachable", () => {
  const guide = text(SOURCE);
  const example = text(EXAMPLE);

  // Every numbered check, the shared rules for 12 and 13 and the done line are reachable from the example.
  assert.deepEqual(missingChecks(guide, example), []);
  const all = locators(example).map((l) => l.text);
  for (const line of ["Checks 12 and 13 each run one script.", "**Done when** every item above has a result for every issue in the pass.", "**Choices are made and sourced:**", "## Public drafts"]) {
    assert.ok(all.includes(line), line);
  }

  // The report template is the guide's, field for field, and the read-only rule and 40-line limit survive.
  assert.equal(report(example), report(guide));
  assert.match(example, /\*\*Read only\.\*\* Edit no file, issue or label\./);
  assert.match(example, /under 40 lines/);
  assert.match(example, /A finding never ends the check, and every finding goes in the report\./);

  // The scenario: check 4 finds a screen with no slice, check 3 finds a loop. Both reach the report, in check order.
  const out = fileReport(example, {
    pass: 2, date: "2026-12-21", issues: 9,
    findings: [
      { check: 3, what: "#41 depends on #44, #44 depends on #41 (loop)", goes: "fix #44" },
      { check: 4, what: "Settings screen in design.md \"Screens\" has no slice", goes: "new issue" },
    ],
  });
  assert.deepEqual(out, [
    "Consistency check · pass 2 · 2026-12-21 · 9 issues read",
    "Clean: no",
    "",
    "1. [3] #41 depends on #44, #44 depends on #41 (loop) → fix #44",
    "2. [4] Settings screen in design.md \"Screens\" has no slice → new issue",
  ]);
  assert.ok(out.length < 40);

  // The two passages the findings need are the guide's own items 3 and 4.
  assert.match(passage(guide, "**Dependencies work:**"), /^3\. .*no chain loops back on itself\.$/);
  assert.match(passage(guide, "**Every screen**"), /^4\. .*has a slice that builds it\.$/);
});

test("contrast: dropping or merging away a check line is caught", () => {
  const guide = text(SOURCE);
  const example = text(EXAMPLE);
  const dropped = example.replace(/^- 4 find: .*\n/m, "");
  assert.deepEqual(missingChecks(guide, dropped), [4]);
  // Combining checks 3 and 4 under one number reaches only that number's item.
  const merged = example.replace(/^- 3 (find: .*)\n- 4 (find: .*)\n/m, "- 3 $1 and $2\n");
  assert.deepEqual(missingChecks(guide, merged), [4]);
  // A locator pointed at the wrong item does not count for its number.
  const wrong = example.replace("- 13 find: `**Gates say what is allowed (default deny):**`", "- 13 find: `**Thin steps:**`");
  assert.deepEqual(missingChecks(guide, wrong), [13]);
});

test("the return route costs fewer UTF-8 bytes than rereading the guide, with its further reads counted", () => {
  const guide = text(SOURCE);
  const example = text(EXAMPLE);
  // Before: the whole guide. After: the example plus the two passages this scenario opens (checks 3 and 4).
  const before = bytes(guide);
  const further = bytes(passage(guide, "**Dependencies work:**")) + bytes(passage(guide, "**Every screen**"));
  const after = bytes(example) + further;
  assert.ok(after < before, `after ${after} B is not under before ${before} B`);
  // Even opening every located passage once stays a reroute, not a copy: the example alone is under a third of the guide.
  assert.ok(bytes(example) * 3 < before, `example ${bytes(example)} B`);
});
