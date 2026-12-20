// #3306 slice 2 (M1): a returning worker finds the Go convention for stored times by reading one passage of
// build/references/app-conventions-go.md instead of the whole file. The example in scripts/lean/examples/selection-go-time/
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
import { ANSWER, FILE, HEADING, TREES, passage, readCall, replay } from "../../scripts/lean/examples/selection-go-time/selection.mjs";
import { readsInLine } from "../../scripts/lean/read-lines.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const EXAMPLE = join(REPO, "scripts/lean/examples/selection-go-time");
const SCRIPT = join(EXAMPLE, "selection.mjs");
const text = (tree) => readFileSync(join(REPO, tree, FILE), "utf8");
const size = (tree) => Buffer.byteLength(text(tree), "utf8");

// The decision the reviewer needs, word for word: how an instant is represented in Go, in storage and on the wire,
// and, kept apart, where it is displayed in a zone.
const REPRESENTATION = ["**Instants are `time.Time` in UTC.**", "The database column is `timestamptz`, never `timestamp`.",
  "The API sends RFC 3339 with a `Z`.", "**Three different types, never mixed:**", "| Instant | when a note was created | `time.Time` in UTC, `timestamptz` |"];
const DISPLAY = ["**Show times in the user's zone** at the edge, in the web app.", "The server uses `t.In(loc)` only for what it sends itself, such as an email."];
// The section's other conditions and stop rules stay with it.
const RULES = ["**Never parse an ambiguous string.**", "`time.Now()` is called only by the system clock in `internal/platform/clock`",
  "**Calendar days and hours differ.**", "**Why:** time bugs hide"];
// Unrelated instructions the full read would carry and the passage must not.
const UNRELATED = ["# App conventions for a Go backend", "## Find a rule", "## 10. Money", "## 12. A standard database", "## 13. Logging",
  "apperror", "huma on `net/http`'s ServeMux", "**Money columns** follow rule 10", "slog"];

test("AC-3306-2-1: WHEN a reviewer checks a response timestamp against storage THEN the passage found by its heading holds the time rule and leaves unrelated instructions out", () => {
  for (const tree of TREES) {
    const whole = text(tree);
    const sel = passage(whole);
    assert.ok(sel.text.startsWith(`${HEADING}\n`), `${tree}: the passage starts at its heading`);
    assert.equal((sel.text.match(/^## /gm) ?? []).length, 1, `${tree}: the passage holds one section`);
    assert.ok(whole.includes(sel.text), `${tree}: the passage is the file's own text`);
    for (const kept of [...REPRESENTATION, ...DISPLAY, ...RULES]) assert.ok(sel.text.includes(kept), `${tree}: the passage keeps ${kept}`);
    for (const left of UNRELATED) {
      assert.ok(whole.includes(left), `${tree}: the control still holds ${left}`);
      assert.ok(!sel.text.includes(left), `${tree}: the passage leaves out ${left}`);
    }
  }
  assert.equal(text(TREES[0]), text(TREES[1]), "both skill mirrors carry the same reference");
});

test("AC-3306-2-1: WHEN the answer is stated THEN representation and display stay two separate rules", () => {
  const sel = passage(text(TREES[0])).text;
  const representation = sel.indexOf(REPRESENTATION[0]);
  const display = sel.indexOf(DISPLAY[0]);
  assert.ok(representation >= 0 && display > representation, "the section states representation, then display");
  assert.notEqual(sel.split("\n").find((l) => l.includes(REPRESENTATION[0])), sel.split("\n").find((l) => l.includes(DISPLAY[0])),
    "representation and display are different bullets");
  for (const word of ["UTC", "timestamptz", "RFC 3339", "representation", "Display is separate", "user's zone", "t.In(loc)"]) {
    assert.ok(ANSWER.includes(word), `the answer says ${word}`);
  }
  const readme = readFileSync(join(EXAMPLE, "README.md"), "utf8");
  for (const part of ["**Task.**", "**Answer.**", "**Source.**", "**Replay.**", "node scripts/lean/examples/selection-go-time/selection.mjs", HEADING]) {
    assert.ok(readme.includes(part), `the README gives ${part}`);
  }
  assert.ok(readme.includes("replay estimate, never live evidence"), "the README says it is an estimate");
  assert.doesNotMatch(readme, /\b\d+ ?(?:B|bytes|lines?)\b|\bline \d+/i, "the README hard-codes no byte total or line number");
});

test("AC-3306-2-2: WHEN the passage read and the whole-file control are replayed on both mirrors THEN every read resolves and the passage costs fewer bytes", () => {
  const dir = tmp("onrails-selection-go-time-");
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

test("AC-3306-2-2: WHEN the repeatable command runs THEN it prints both byte counts for both mirrors and leaves no temp folder", () => {
  const dir = tmp("onrails-selection-go-time-cmd-");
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

test("AC-3306-2-2 catches: a stale line number, a missing heading and a malformed synthetic read", () => {
  const whole = text(TREES[0]);
  const sel = passage(whole);
  // A line added above the section moves it; the anchor follows, a stored offset would not.
  const moved = passage(`note\n${whole}`);
  assert.equal(moved.offset, sel.offset + 1);
  assert.equal(moved.text, sel.text);
  assert.throws(() => passage(whole.replace(`${HEADING}\n`, "## 11. Clocks\n")), /expected one "## 11\. Time" heading, found 0/);
  assert.throws(() => passage(`${whole}\n${HEADING}\n`), /found 2/);
  // The synthetic call is a real structured Read that read-lines parses back as written.
  const [call] = readsInLine(readCall({ file_path: `/x/.agents/skills/${FILE}`, offset: sel.offset, limit: sel.limit }));
  assert.deepEqual(call, { file: `/x/.agents/skills/${FILE}`, offset: sel.offset, limit: sel.limit });
});
