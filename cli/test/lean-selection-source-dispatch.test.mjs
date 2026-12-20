// #3303 slice 5: scripts/lean/examples/selection-source-dispatch/ prices the unattended CTO passage of research/SKILL.md
// against the whole file through scripts/lean/read-lines.mjs (unchanged), once per skill tree. Synthetic Read calls only:
// no scenario run, no model call. The passage is found by heading anchors, so nothing here hard-codes a line number or
// a byte total: every expected number is measured from the current file in the test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";
import { passage, replay, TASK } from "../../scripts/lean/examples/selection-source-dispatch/replay.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/examples/selection-source-dispatch/replay.mjs");
const TREES = [".agents/skills", ".claude/skills"];
const source = (tree) => readFileSync(join(REPO, tree, TASK.source), "utf8");

test("AC-5-1: the example names the task, answer, source, anchors and a repeatable command", () => {
  assert.equal(TASK.source, "research/SKILL.md");
  assert.match(TASK.task, /coordinator receives a technical question during a sweep/);
  for (const key of ["answer", "start", "stop", "command", "kind"]) assert.equal(typeof TASK[key], "string", key);
  assert.match(TASK.answer, /Library checked:/);
  assert.match(TASK.answer, /no person in the step/);
  assert.match(TASK.kind, /Replay estimate/);
  assert.match(TASK.kind, /not a change to the required reads/);
  assert.match(TASK.command, /^node scripts\/lean\/examples\/selection-source-dispatch\/replay\.mjs /);
  assert.doesNotMatch(JSON.stringify(TASK), /"(offset|limit|line|bytes)"\s*:/, "no stored line numbers or byte totals");
});

test("AC-5-1: the selected passage is the whole unattended CTO section, with its library-first condition, who answers and its stop rules", () => {
  for (const tree of TREES) {
    const text = source(tree);
    const found = passage(text);
    assert.ok(found.text.startsWith(`${TASK.start}\n`), `${tree}: starts at the heading`);
    assert.ok(text.slice(text.indexOf(found.text) + found.text.length).startsWith(TASK.stop), `${tree}: ends right before the next section`);
    for (const need of TASK.required) assert.ok(found.text.includes(need), `${tree}: keeps ${need}`);
    for (const left of TASK.excluded) {
      assert.ok(text.includes(left), `${tree}: the control still holds ${left}`);
      assert.ok(!found.text.includes(left), `${tree}: leaves out ${left}`);
    }
  }
});

test("AC-5-2: the replay resolves every read and costs fewer bytes than the whole-file control, on both skill mirrors", () => {
  for (const tree of TREES) {
    const text = source(tree);
    const r = replay(join(REPO, tree));
    const whole = Buffer.byteLength(text, "utf8");
    const part = Buffer.byteLength(passage(text).text, "utf8");
    assert.deepEqual([r.selected.reads, r.selected.boundedReads, r.selected.unresolved, r.selected.unpriced], [1, 1, 0, 0], tree);
    assert.deepEqual([r.control.reads, r.control.boundedReads, r.control.unresolved, r.control.unpriced], [1, 0, 0, 0], tree);
    assert.equal(r.selected.selectedBytes, part, `${tree}: bounded read prices the passage`);
    assert.equal(r.passageBytes, part);
    assert.equal(r.control.selectedBytes, whole, `${tree}: the control prices the whole file`);
    assert.equal(r.selected.fullBytes, whole);
    assert.ok(r.selected.selectedBytes < r.control.selectedBytes, `${tree}: fewer bytes than the control`);
    assert.equal(r.savedBytes, whole - part);
  }
});

test("AC-5-2: the command prints both byte counts for each mirror, with no checkout path", () => {
  for (const tree of TREES) {
    const out = spawnSync(process.execPath, [SCRIPT, "--json", "--skills", join(REPO, tree)], { encoding: "utf8", env: safeEnv() });
    assert.equal(out.status, 0, out.stderr);
    const r = JSON.parse(out.stdout);
    assert.equal(r.control.selectedBytes, Buffer.byteLength(source(tree), "utf8"));
    assert.ok(r.selected.selectedBytes > 0 && r.selected.selectedBytes < r.control.selectedBytes);
    assert.ok(!out.stdout.includes(REPO), "no checkout path in the output");
    const plain = spawnSync(process.execPath, [SCRIPT, "--skills", join(REPO, tree)], { encoding: "utf8", env: safeEnv() });
    assert.equal(plain.status, 0, plain.stderr);
    assert.match(plain.stdout, new RegExp(`Passage: ${r.selected.selectedBytes} bytes .* Whole file: ${r.control.selectedBytes} bytes\\.`));
    assert.match(plain.stdout, /Unresolved reads: 0\./);
  }
});

test("AC-5-1 catches: anchors follow moved text, and a missing or renamed section is refused, not priced", () => {
  const text = source(TREES[0]);
  const base = passage(text);
  const moved = passage(`# Added\n\nOne more line.\n\n${text}`);
  assert.equal(moved.text, base.text, "the same passage after lines are added above it");
  assert.equal(moved.offset, base.offset + 4);
  assert.throws(() => passage(text.replace(`${TASK.start}\n`, "## Unattended questions\n")), /start heading/);
  assert.throws(() => passage(text.replace(TASK.stop, "## Something else")), /stop heading/);
  assert.throws(() => passage(text.replace(TASK.stop, `## Inserted\n\n${TASK.stop}`)), /stop heading/, "a section split in two is not complete");
  assert.throws(() => passage(`${text}\n${TASK.start}\n`), /not unique/);
});
