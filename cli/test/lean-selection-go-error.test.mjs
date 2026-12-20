// #3306 slice 1 (M1): a returning worker finds how a Go handler represents a failed operation by reading one passage of
// build/references/app-conventions-go.md instead of the whole file. The example in scripts/lean/examples/selection-go-error/
// finds the passage by its heading, replays a bounded synthetic Read of it and a whole-file control through
// scripts/lean/read-lines.mjs (unchanged), on both skill mirrors. No line number or byte total is stored anywhere:
// each expected count is read from the current files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { ANSWER, FILE, HEADING, TREES, passage, readCall, replay } from "../../scripts/lean/examples/selection-go-error/selection.mjs";
import { readsInLine } from "../../scripts/lean/read-lines.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const EXAMPLE = join(REPO, "scripts/lean/examples/selection-go-error");
const SCRIPT = join(EXAMPLE, "selection.mjs");
const text = (tree) => readFileSync(join(REPO, tree, FILE), "utf8");
const size = (tree) => Buffer.byteLength(text(tree), "utf8");

// The decision the handler needs, word for word. The internal side: the typed error, its code list, wrapping and the
// boundary that logs and maps it.
const INTERNAL = ["One `apperror.Error` with a `Code`, a `Message` and a wrapped cause.",
  "`validation`, `unauthenticated`, `forbidden`, `not_found`, `conflict`, `too_large`, `rate_limited`, `internal`, `unavailable`",
  "**Wrap, don't replace:** `fmt.Errorf(\"create note: %w\", err)`.", "**Logged once, at the boundary:** the error middleware or the job runner.",
  "// the boundary maps an unknown error to internal"];
// The public side, kept apart: the one envelope and what a caller may see.
const PUBLIC = ["**One error envelope,**", "`{\"ok\": false, \"error\": {\"code\", \"message\", \"requestId\", \"fields\"?}}`",
  "in its `NewError` hook", "**Unexpected ones get a short message and the request ID:**", "No stack, SQL or internal name reaches the caller."];
// The section's other conditions and stop rules stay with it.
const RULES = ["Add a code there, never a one-off string.", "**Expected errors say what happened and what to do next**",
  "Test with `errors.Is` and `errors.As`, never the message text. Never `_ = err`.", "with the stack in the log only",
  "**One request ID, end to end.**", "**Why:** an error system added late"];
// Unrelated instructions the full read would carry and the passage must not.
const UNRELATED = ["# App conventions for a Go backend", "## Find a rule", "## 8. A versioned API from day one", "## 10. Money",
  "## 13. Logging", "## 15. OpenAPI for every public route", "Amounts in different currencies can't be added.", "**Never `float64` for money.**",
  "`error_code` (on warn and error)", "If `Check` returns an error, deny."];

test("AC-3306-1-1: WHEN a handler must return a service failure THEN the passage found by its heading holds the mapping and response rules and leaves unrelated instructions out", () => {
  for (const tree of TREES) {
    const whole = text(tree);
    const sel = passage(whole);
    assert.ok(sel.text.startsWith(`${HEADING}\n`), `${tree}: the passage starts at its heading`);
    assert.equal((sel.text.match(/^## /gm) ?? []).length, 1, `${tree}: the passage holds one section`);
    assert.ok(whole.includes(sel.text), `${tree}: the passage is the file's own text`);
    for (const kept of [...INTERNAL, ...PUBLIC, ...RULES]) assert.ok(sel.text.includes(kept), `${tree}: the passage keeps ${kept}`);
    for (const left of UNRELATED) {
      assert.ok(whole.includes(left), `${tree}: the control still holds ${left}`);
      assert.ok(!sel.text.includes(left), `${tree}: the passage leaves out ${left}`);
    }
  }
  assert.equal(text(TREES[0]), text(TREES[1]), "both skill mirrors carry the same reference");
});

test("AC-3306-1-2: WHEN the answer is stated THEN the internal error and the public response stay two separate sides", () => {
  const sel = passage(text(TREES[0])).text;
  const bullet = (needle) => sel.split("\n").find((l) => l.includes(needle));
  assert.notEqual(bullet(INTERNAL[0]), bullet(PUBLIC[0]), "the typed error and the envelope are different bullets");
  assert.ok(!bullet(PUBLIC[0]).includes("apperror"), "the envelope names no internal type");
  for (const word of ["apperror.Error", "Code", "fmt.Errorf", "errors.Is", "boundary", "logs it once", "internal", "envelope",
    "requestId", "NewError", "no stack, SQL or internal name"]) {
    assert.ok(ANSWER.includes(word), `the answer says ${word}`);
  }
  const readme = readFileSync(join(EXAMPLE, "README.md"), "utf8");
  for (const part of ["**Task.**", "**Answer.**", "**Source.**", "**Replay.**", "node scripts/lean/examples/selection-go-error/selection.mjs", HEADING]) {
    assert.ok(readme.includes(part), `the README gives ${part}`);
  }
  assert.ok(readme.includes("replay estimate, never live evidence"), "the README says it is an estimate");
  assert.doesNotMatch(readme, /\b\d+ ?(?:B|bytes|lines?)\b|\bline \d+/i, "the README hard-codes no byte total or line number");
});

test("AC-3306-1-2: WHEN the passage read and the whole-file control are replayed on both mirrors THEN every read resolves and the passage costs fewer bytes", () => {
  const dir = tmp("onrails-selection-go-error-");
  for (const tree of TREES) {
    const r = replay(tree, dir);
    const sel = passage(text(tree));
    for (const row of [r.totals.selected, r.totals.control]) {
      assert.equal(row.unresolved, 0, `${tree}: no unresolved read`);
      assert.equal(row.unpriced, 0, `${tree}: no unpriced read`);
      assert.equal(row.reads, 1, `${tree}: one priced read`);
    }
    assert.deepEqual(r.totals.selected, r.selected, `${tree}: the passage read is charged to the build skill`);
    assert.deepEqual(r.totals.control, r.control, `${tree}: the control read is charged to the build skill`);
    assert.equal(r.selected.boundedReads, 1, `${tree}: the passage read is bounded`);
    assert.equal(r.selected.selectedLines, sel.lines);
    assert.equal(r.selected.selectedBytes, sel.bytes, `${tree}: read-lines prices exactly the passage`);
    assert.equal(r.selected.fullBytes, size(tree));
    assert.equal(r.control.boundedReads, 0, `${tree}: the control is a whole-file read`);
    assert.equal(r.control.selectedBytes, size(tree), `${tree}: the control costs the whole file`);
    assert.ok(r.selected.selectedBytes < r.control.selectedBytes, `${tree}: ${r.selected.selectedBytes} B is under the ${r.control.selectedBytes} B whole file`);
  }
});

test("AC-3306-1-2: WHEN the repeatable command runs THEN it prints both byte counts for both mirrors and leaves no temp folder", () => {
  const dir = tmp("onrails-selection-go-error-cmd-");
  const env = safeEnv({ TMPDIR: dir, TMP: dir, TEMP: dir });
  const out = spawnSync(process.execPath, [SCRIPT, "--json"], { encoding: "utf8", env });
  assert.equal(out.status, 0, out.stderr);
  const report = JSON.parse(out.stdout);
  assert.deepEqual(report.trees.map((t) => t.tree), TREES);
  for (const t of report.trees) {
    assert.equal(t.selected.selectedBytes, passage(text(t.tree)).bytes);
    assert.equal(t.control.selectedBytes, size(t.tree));
  }
  assert.match(report.label, /Replay estimate/);
  assert.deepEqual(readdirSync(dir), [], "the command removes its temp folder");
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--bogus"], { encoding: "utf8", env }).status, 2, "a bad argument exits 2");
});

test("AC-3306-1-2 catches: a stale line number, a missing heading and a malformed synthetic read", () => {
  const whole = text(TREES[0]);
  const sel = passage(whole);
  // A line added above the section moves it; the anchor follows, a stored offset would not.
  const moved = passage(`note\n${whole}`);
  assert.equal(moved.offset, sel.offset + 1);
  assert.equal(moved.text, sel.text);
  assert.throws(() => passage(whole.replace(`${HEADING}\n`, "## 5. Errors\n")), /expected one "## 5\. One error system from day one" heading, found 0/);
  assert.throws(() => passage(`${whole}\n${HEADING}\n`), /found 2/);
  // The synthetic call is a real structured Read that read-lines parses back as written.
  const [call] = readsInLine(readCall({ file_path: `/x/.agents/skills/${FILE}`, offset: sel.offset, limit: sel.limit }));
  assert.deepEqual(call, { file: `/x/.agents/skills/${FILE}`, offset: sel.offset, limit: sel.limit });
});
