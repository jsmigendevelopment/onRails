// Tests for split parents and exceptions on the Size: line (#375, #400): a split parent names its open children and is
// never ready, and an exception gives a real reason. Moved from issue-size.test.mjs, which keeps the estimate reader.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { checkSizes, readSize } from "../../.agents/skills/issues/scripts/check-issue-size.mjs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const SCRIPT = fileURLToPath(new URL("../../.agents/skills/issues/scripts/check-issue-size.mjs", import.meta.url));
const skill = read(".agents/skills/issues/SKILL.md");
const consistency = read(".agents/skills/issues/references/consistency.md");
const template = read(".agents/skills/issues/templates/slice.md");

// An issue body written from the template, with its Size line filled in.
const body = (size) => template.replace(/^\*\*Size:\*\*.*$/m, `**Size:** ${size}`);
const author = { login: "fixture-owner" };
const issue = (number, size, title = `Issue ${number}`) => ({ number, title, body: body(size), author, editor: null, lastEditedAt: null });
// A folder trust.mjs can tell is a project, so the approvals in ONRAILS_TRUSTED_ACCOUNTS count.
const project = () => {
  const cwd = tmp();
  mkdirSync(join(cwd, ".onrails"));
  return cwd;
};
const run = (args, input, cwd = project()) =>
  spawnSync(process.execPath, [SCRIPT, ...args], { cwd, input, encoding: "utf8", env: safeEnv({ HOME: cwd, USERPROFILE: cwd, ONRAILS_TRUSTED_ACCOUNTS: author.login }) });

test("AC-375-1: WHEN an issue is split THEN the parent's Size line names its children and the check passes it", () => {
  assert.match(skill, /The parent's Size line becomes `Size: split into #<child>, #<child>`/);
  assert.match(skill, /The parent never gets `status:ready` and is never built/);
  assert.match(template, /The parent of a split: "Size: split into #<child>, #<child>"/);
  assert.deepEqual(readSize(body("split into #12, #13")), { estimate: null, exception: null, split: [12, 13] });
  assert.deepEqual(readSize(body("about 2,400 lines · split into #12 and #13")), { estimate: 2400, exception: null, split: [12, 13] });
  const children = [issue(12, "about 600 lines · cli/src"), issue(13, "about 600 lines · cli/test")];
  assert.deepEqual(checkSizes([issue(10, "split into #12, #13"), issue(11, "about 2,400 lines · split into #12 and #13"), ...children]), []);
  assert.deepEqual(checkSizes([issue(14, "about 2,400 lines · split into two", "Not split yet")]),
    ["#14 Not split yet: the estimate is 2,400 lines, 1,000 or more. Split it into child issues, or write `Size: exception: <reason>`."]);
});

test("AC-375-2: WHEN exception: or split into sits inside the files THEN it doesn't count", () => {
  for (const size of ["1,500 lines · cli/src, no exception: really", "2,400 lines · cli/src, split into #12 and #13 later"]) {
    assert.match(checkSizes([issue(12, size, "Big step"), issue(13, "200 lines")])[0], /^#12 Big step: the estimate is [\d,]+ lines, 1,000 or more\./, size);
  }
});

test("AC-375-2: WHEN a split parent names no other issue in the list, or itself, THEN the check fails and names it", () => {
  assert.deepEqual(checkSizes([issue(10, "split into #9998, #9999", "Parent")]),
    ["#10 Parent: none of its children (#9998, #9999) is open in this list. Close it once its last child merges, or name its open children."]);
  assert.deepEqual(checkSizes([issue(10, "split into #10, #12", "Parent"), issue(12, "300 lines")]),
    ["#10 Parent: the split names itself. Name its child issues: `Size: split into #<child>, #<child>`."]);
  assert.deepEqual(checkSizes([issue(10, "split into #12, #9999", "Parent"), issue(12, "300 lines")]), []);
});

test("AC-375-2: WHEN a split parent is ready, by label or by its file's Status line, THEN the check fails", () => {
  const ready = "#10 Parent: a split parent is never ready. Remove `status:ready`, or in a file write `Status: blocked`, until its last child is done.";
  const parent = { ...issue(10, "split into #12, #13", "Parent"), labels: [{ name: "status:ready" }] };
  const r = run([], JSON.stringify([parent, issue(12, "300 lines"), issue(13, "300 lines")]));
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.stdout.trim().split("\n")[0], ready);
  const dir = tmp();
  put(dir, "docs/issues/010-parent.md", `# Parent\n\nStatus: ready\n\n${body("split into #12")}`);
  put(dir, "docs/issues/012-child.md", `# Child\n\nStatus: ready\n\n${body("300 lines · cli/src")}`);
  const files = run(["docs/issues/010-parent.md", "docs/issues/012-child.md"], "", dir);
  assert.equal(files.status, 1, files.stderr);
  assert.equal(files.stdout.trim().split("\n")[0], ready);
  put(dir, "docs/issues/010-parent.md", `# Parent\n\nStatus: blocked\n\n${body("split into #12")}`);
  assert.equal(run(["docs/issues/010-parent.md", "docs/issues/012-child.md"], "", dir).status, 0);
  assert.match(skill, /In `docs\/issues\/`, the parent's file says `Status: blocked` until its last child is `done`/);
  assert.match(consistency, /a split parent that names no other open issue, names itself, or is ready/);
});

const noReason = (n, title) => `#${n} ${title}: the Size: exception has no reason. Write \`Size: exception: <reason>\`.`;
const neverReady = "#10 Parent: a split parent is never ready. Remove `status:ready`, or in a file write `Status: blocked`, until its last child is done.";

test("AC-375-2: WHEN an exception's reason is empty or a placeholder THEN the check fails it as no reason", () => {
  const reasons = ["none", "n/a", "-", "N/A.", "na", "no", "nil", "null", "TBD", "todo", "unknown", "?", "--", "<reason>", "reason", "(none)"];
  for (const reason of reasons) {
    assert.deepEqual(checkSizes([issue(5, `about 1,500 lines · exception: ${reason}`, "Empty reason")]), [noReason(5, "Empty reason")], reason);
    assert.deepEqual(checkSizes([issue(5, `exception: ${reason}`, "Empty reason")]), [noReason(5, "Empty reason")], reason);
  }
  assert.deepEqual(checkSizes([issue(5, "exception: no way to split a rename")]), []);
});

test("AC-375-2: WHEN a split parent's file has no status line or any status but blocked THEN the check fails it", () => {
  const dir = tmp();
  put(dir, "docs/issues/012-child.md", `# Child\n\nStatus: ready\n\n${body("300 lines · cli/src")}`);
  const files = ["docs/issues/010-parent.md", "docs/issues/012-child.md"];
  for (const status of ["", "**Status:** ready\n\n", "- Status: ready\n\n", "Status: in-progress\n\n", "status: Ready\n\n"]) {
    put(dir, "docs/issues/010-parent.md", `# Parent\n\n${status}${body("about 2,400 lines · split into #12, #13")}`);
    const r = run(files, "", dir);
    assert.equal(r.status, 1, status);
    assert.equal(r.stdout.trim().split("\n")[0], neverReady, status);
  }
  for (const status of ["**Status:** blocked", "- Status: blocked", "- **Status**: blocked"]) {
    put(dir, "docs/issues/010-parent.md", `# Parent\n\n${status}\n\n${body("split into #12")}`);
    assert.equal(run(files, "", dir).status, 0, status);
  }
  assert.match(consistency, /or in a file any status but `Status: blocked`/);
});

test("AC-375-2: WHEN one Size value states both an exception and a split THEN the check fails it", () => {
  const both = { ...issue(10, "about 2,400 lines · split into #12 · exception: big", "Parent"), labels: ["status:ready"] };
  assert.deepEqual(checkSizes([both, issue(12, "300 lines")]),
    ["#10 Parent: the Size: line states both an exception and a split. Keep one."]);
});

test("AC-375-2: WHEN labels aren't a list THEN the script exits 2, and a ready label matches in any case", () => {
  for (const labels of ["status:ready", { nodes: [{ name: "status:ready" }] }]) {
    const r = run([], JSON.stringify([{ ...issue(10, "300 lines"), labels }]));
    assert.equal(r.status, 2, JSON.stringify(labels));
    assert.match(r.stderr, /labels must be a list/);
    assert.doesNotMatch(r.stderr, /at .*\.mjs:\d+/);
  }
  const parent = { ...issue(10, "split into #12", "Parent"), labels: [{ name: "Status:Ready" }] };
  assert.deepEqual(checkSizes([parent, issue(12, "300 lines")]), [neverReady]);
});

test("AC-400-1: WHEN an exception's reason names an issue or says it is split THEN the check fails it as both", () => {
  const both = "#10 Parent: the Size: line states both an exception and a split. Keep one.";
  const children = [issue(12, "300 lines"), issue(13, "300 lines")];
  for (const size of ["exception: split into #12, #13", "about 2,400 lines · exception: split into #12, #13",
    "exception: see #12", "exception: split into child issues", "exception: already split", "exception: was split in two"]) {
    assert.deepEqual(checkSizes([{ ...issue(10, size, "Parent"), labels: ["status:ready"] }, ...children]), [both], size);
  }
  for (const reason of ["no way to split a rename", "can't be split into parts: one generated client", "too risky to split up",
    "splitting it would break the migration order", "a mechanical rename across every module"]) {
    assert.deepEqual(checkSizes([issue(5, `exception: ${reason}`)]), [], reason);
  }
});

test("AC-400-1: WHEN an exception's reason is a placeholder of more than one word THEN the check fails it as no reason", () => {
  for (const reason of ["no reason", "none yet", "not needed", "TBD later", "nope", "None for now.", "n/a yet", "TODO: write one"]) {
    assert.deepEqual(checkSizes([issue(5, `exception: ${reason}`, "Empty reason")]), [noReason(5, "Empty reason")], reason);
  }
  for (const reason of ["none of it can be split: one generated client", "null checks across every module", "no way to split a rename"]) {
    assert.deepEqual(checkSizes([issue(5, `exception: ${reason}`)]), [], reason);
  }
});

test("AC-400-1: WHEN a split reason has a 'too' or 'hard' in an earlier clause, or splits in other words, THEN it still fails as both", () => {
  const both = "#10 Parent: the Size: line states both an exception and a split. Keep one.";
  const children = [issue(12, "300 lines"), issue(13, "300 lines")];
  for (const reason of ["too big, split into child issues", "too large; split into 12 and 13",
    "2,400 lines is too big for one PR, split into child issues", "hard to review in one go, so split into child issues",
    "splitting into child issues", "broken into two child issues", "Split.", "not split yet, children 12 and 13"]) {
    const parent = { ...issue(10, `exception: ${reason}`, "Parent"), labels: ["status:ready"] };
    assert.deepEqual(checkSizes([parent, ...children]), [both], reason);
  }
  for (const reason of ["can't be split into parts: one generated client", "too risky to split up", "no way to split a rename",
    "a codegen run, so it can't be broken into parts"]) {
    assert.deepEqual(checkSizes([issue(5, `exception: ${reason}`)]), [], reason);
  }
});

test("AC-400-1: WHEN a 'too big' is joined to the split by a dash, a slash, so or and THEN it still fails as both", () => {
  const both = "#10 Parent: the Size: line states both an exception and a split. Keep one.";
  const children = [issue(12, "300 lines"), issue(13, "300 lines")];
  for (const reason of ["too big - split into child issues", "too big — split into child issues", "too big / split into child issues",
    "too big so split into child issues", "too big and split into child issues", "too big to review so split into three child issues"]) {
    const parent = { ...issue(10, `exception: ${reason}`, "Parent"), labels: ["status:ready"] };
    assert.deepEqual(checkSizes([parent, ...children]), [both], reason);
  }
  for (const reason of ["can't be split into parts: one generated client", "too risky to split up", "a single rename that cannot be split"]) {
    assert.deepEqual(checkSizes([issue(5, `exception: ${reason}`)]), [], reason);
  }
});

test("AC-400-1: WHEN a reason is a placeholder like nothing, TBC or later THEN the check fails it as no reason", () => {
  for (const reason of ["nothing", "no reason yet", "TBC", "to be decided", "unknown yet", "later", "Later."]) {
    assert.deepEqual(checkSizes([issue(5, `exception: ${reason}`, "Empty reason")]), [noReason(5, "Empty reason")], reason);
  }
  assert.match(read("docs/decisions/375-3.md"), /\*\*Later:\*\*[^\n]*400-1/);
});

test("AC-400-1: WHEN a split parent on stdin has no labels field THEN the script exits 2 and names labels", () => {
  const children = [issue(12, "300 lines"), issue(13, "300 lines")];
  const parent = issue(10, "split into #12, #13", "Parent");
  for (const input of [parent, { ...parent, labels: null }]) {
    const r = run([], JSON.stringify([input, ...children]));
    assert.equal(r.status, 2, r.stdout);
    assert.match(r.stderr, /expected a JSON list of issues with number, title, body and labels/);
    assert.match(r.stderr, /#10 is a split parent with no labels/);
  }
  assert.equal(run([], JSON.stringify([{ ...parent, labels: [] }, ...children])).status, 0);
  assert.equal(run([], JSON.stringify(children)).status, 0, "issues that split nothing still read without labels");
  assert.match(read("docs/decisions/375-1.md"), /\*\*Decision:\*\*[^\n]*--json number,title,body,labels/);
});

test("AC-433-1: WHEN a real reason has 'so' or 'and' inside a negation, or the split is the subject of a consequence, THEN it passes", () => {
  for (const reason of ["not so easy to split into parts", "too risky and costly to split into parts",
    "cannot be safely and cleanly split into parts", "hard to review but harder to split into parts",
    "mechanical rename: splitting into parts would break the build"]) {
    assert.deepEqual(checkSizes([issue(5, `exception: ${reason}`)]), [], reason);
  }
  assert.match(consistency, /exits 2 when it gets no issue, or a split parent with no `labels` field/);
});

test("AC-433-1: WHEN 'so', 'and', 'then' or 'but' is followed by the split THEN the reason still fails as both", () => {
  const both = "#10 Parent: the Size: line states both an exception and a split. Keep one.";
  const children = [issue(12, "300 lines"), issue(13, "300 lines")];
  for (const reason of ["too big and split into child issues", "too big so we split it into child issues",
    "too big, and it was split into child issues", "too big then split into child issues", "too big but already split",
    "splitting into child issues would be cleaner, so it was split into parts", "splitting into child issues would be cleaner"]) {
    const parent = { ...issue(10, `exception: ${reason}`, "Parent"), labels: ["status:ready"] };
    assert.deepEqual(checkSizes([parent, ...children]), [both], reason);
  }
});
