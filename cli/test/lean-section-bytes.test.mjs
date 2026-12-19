// Tests for scripts/lean/section-bytes.mjs (#2617): each target's expanded instruction bytes broken down by AGENTS.md
// heading, plus the preamble and the import wrapper. Synthetic fixtures only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { measureAll } from "../../scripts/lean/context-size.mjs";
import { breakdownAll, sections } from "../../scripts/lean/section-bytes.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = fileURLToPath(new URL("../../scripts/lean/section-bytes.mjs", import.meta.url));

// 12 + 40 + 48 UTF-8 bytes. The multibyte letters catch a character count, and the fenced line catches a fence ignored.
const PREAMBLE = "# Synthetic\n";
const FIRST = "## Café\nNaïve rules, all of it UTF-8.\n";
const SECOND = "## Second\n```\n## not a heading\n```\nEnd — fin.\n";

function fixture({ agents = PREAMBLE + FIRST + SECOND, claude = "@AGENTS.md\n" } = {}) {
  const root = tmp("onrails-section-bytes-");
  put(root, "AGENTS.md", agents);
  put(root, "CLAUDE.md", claude);
  return root;
}

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
const bytesBy = (t) => t.rows.map((r) => [r.label, r.bytes]);

test("AC-2617-1: WHEN the fixture contains a 12-byte preamble and two sections of 40 and 48 UTF-8 bytes THEN the breakdown accounts for exactly 100 bytes as 12 + 40 + 48", () => {
  assert.deepEqual([PREAMBLE, FIRST, SECOND].map((s) => Buffer.byteLength(s, "utf8")), [12, 40, 48]);
  const root = fixture();
  const out = run("--json", "--root", root);
  assert.equal(out.status, 0, out.stderr);
  const report = JSON.parse(out.stdout);
  const codex = report.targets.find((t) => t.target === "codex");
  assert.deepEqual(bytesBy(codex), [["preamble (before the first heading)", 12], ["## Café", 40], ["## Second", 48]]);
  assert.equal(codex.bytes, 100);

  // CLAUDE.md is "@AGENTS.md\n": the same three rows plus its 1-byte wrapper.
  const claude = report.targets.find((t) => t.target === "claude-code");
  assert.deepEqual(bytesBy(claude).map(([, b]) => b), [12, 40, 48, 1]);
  assert.equal(claude.rows.at(-1).part, "wrapper");
  assert.equal(claude.bytes, 101);

  const text = run("--root", root);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^ +12 +~3 {2}preamble \(before the first heading\)$/m);
  assert.match(text.stdout, /^ +40 +~10 {2}## Café$/m);
  assert.match(text.stdout, /^ +48 +~12 {2}## Second$/m);
  assert.match(text.stdout, /^ +100 +~25 {2}total \(context-size instructions\)$/m);
});

test("AC-2617-1: WHEN a section grows THEN only its row and the total follow, so the result is not a constant", () => {
  const codex = breakdownAll(fixture({ agents: PREAMBLE + FIRST + SECOND + "More.\n" })).targets.find((t) => t.target === "codex");
  assert.deepEqual(codex.rows.map((r) => r.bytes), [12, 40, 54]);
  assert.equal(codex.bytes, 106);
});

test("every target's rows add up to context-size's instructions bytes, here and on the kit itself", () => {
  for (const root of [fixture({ claude: "# Claude\n\n@AGENTS.md\n\nAfter.\n" }), REPO]) {
    const sizes = Object.fromEntries(measureAll(root).targets.map((t) => [t.target, t.parts.find((p) => p.part === "instructions").bytes]));
    for (const t of breakdownAll(root).targets) {
      assert.equal(t.rows.reduce((sum, r) => sum + r.bytes, 0), t.bytes, t.target);
      assert.equal(t.bytes, sizes[t.target], t.target);
    }
  }
});

test("a CLAUDE.md that doesn't import AGENTS.md is broken down by its own headings, with no wrapper row", () => {
  const claude = breakdownAll(fixture({ claude: "Intro\n## Own\nText\n" })).targets.find((t) => t.target === "claude-code");
  assert.deepEqual(bytesBy(claude), [["preamble (before the first heading)", 6], ["## Own", 12]]);
});

// #2891 slice 3: a fence closes only on its own marker, at least as long as the opener, with nothing after it.
const labelsOf = (text) => sections(text).map((r) => r.label);
const sumOf = (text) => sections(text).reduce((sum, r) => sum + r.bytes, 0);

test("AC-M1-Bytes-3: WHEN a four-tilde fence holds a three-tilde example line THEN the heading inside stays fenced and the real heading after the closing four is attributed its bytes", () => {
  const before = "# P\n## A\n";
  const fenced = "~~~~\n~~~\n## inside\n~~~\n~~~~\n";
  const real = "## Real\nbody\n";
  const text = before + fenced + real;
  const rows = sections(text);
  assert.deepEqual(rows.map((r) => [r.label, r.bytes]), [
    ["preamble (before the first heading)", 4],
    ["## A", 5 + Buffer.byteLength(fenced)],
    ["## Real", Buffer.byteLength(real)],
  ]);
  assert.equal(sumOf(text), Buffer.byteLength(text));
});

test("AC-M1-Bytes-3: WHEN fence markers are mixed or shorter THEN only the same marker at the opening length or longer closes the fence", () => {
  // Backticks inside a tilde fence and tildes inside a backtick fence never close it.
  assert.deepEqual(labelsOf("~~~\n```\n## no\n```\n~~~\n## Yes\n"), ["preamble (before the first heading)", "## Yes"]);
  assert.deepEqual(labelsOf("````\n~~~~\n## no\n```\n## no\n````\n## Yes\n"), ["preamble (before the first heading)", "## Yes"]);
  // A longer closing run closes it; a closing run followed by text does not.
  assert.deepEqual(labelsOf("```\n## no\n`````\n## Yes\n"), ["preamble (before the first heading)", "## Yes"]);
  assert.deepEqual(labelsOf("~~~\n~~~ info\n## no\n~~~\n## Yes\n"), ["preamble (before the first heading)", "## Yes"]);
  // A backtick line with a backtick in its info string is not a fence, so the heading after it counts.
  assert.deepEqual(labelsOf("``` a`b\n## Yes\n"), ["preamble (before the first heading)", "## Yes"]);
  for (const text of ["~~~\n```\n## no\n```\n~~~\n## Yes\n", "````\n~~~~\n## no\n```\n## no\n````\n## Yes\nÉ\n"]) {
    assert.equal(sumOf(text), Buffer.byteLength(text));
  }
});

test("AC-M1-Bytes-3: WHEN the kit is broken down THEN every target still adds up to its total source bytes", () => {
  const root = fixture({ agents: PREAMBLE + "## A\n~~~~\n~~~\n## inside\n~~~~\n## Real\nÉ\n" });
  for (const t of breakdownAll(root).targets) {
    assert.equal(t.rows.reduce((sum, r) => sum + r.bytes, 0), t.bytes, t.target);
    assert.ok(!t.rows.some((r) => r.label === "## inside"), t.target);
    assert.ok(t.rows.some((r) => r.label === "## Real"), t.target);
  }
});

test("the report holds headings and counts only, never body text, and a bare --root exits 2", () => {
  const out = run("--root", fixture());
  assert.doesNotMatch(out.stdout, /Naïve|not a heading|fin\./);
  assert.equal(sections("").reduce((sum, r) => sum + r.bytes, 0), 0);
  const bad = run("--root");
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /^Usage:/);
});
