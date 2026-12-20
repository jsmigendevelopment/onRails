// #3310 slice 3 (M1), AC-3310-3: WHEN a tiny root has two headings, a preamble and a Claude import THEN reconcile
// heading, preamble and wrapper bytes with the expanded instruction count for both targets. Runs the real
// scripts/lean/section-bytes.mjs and scripts/lean/context-size.mjs against scripts/lean/examples/m1-start-sections/root
// and checks the rows against counts worked out here from the fixture text, not by either tool. Synthetic data, no
// network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const DIR = "scripts/lean/examples/m1-start-sections";
const ROOT = `${DIR}/root`;

const read = (name) => readFileSync(join(REPO, DIR, name), "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");

function run(script, args) {
  const out = spawnSync(process.execPath, [join(REPO, "scripts/lean", script), ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

/** Independent split: cut AGENTS.md at the two known heading lines by string search, never by the tool's parser. */
function handCount() {
  const agents = read("root/AGENTS.md");
  const claude = read("root/CLAUDE.md");
  const first = agents.indexOf("## First\n");
  const second = agents.indexOf("## Second\n");
  const core = [bytes(agents.slice(0, first)), bytes(agents.slice(first, second)), bytes(agents.slice(second))];
  // Claude Code replaces the whole "@AGENTS.md" line with the file; the newline after that line stays.
  const wrapper = bytes(claude) - bytes("@AGENTS.md");
  return { core, wrapper, codex: bytes(agents), claude: bytes(agents) + wrapper };
}

test("the example is the case: a preamble, exactly two headings, a one-line Claude wrapper around the import", () => {
  const agents = read("root/AGENTS.md");
  const claude = read("root/CLAUDE.md");
  assert.equal(agents.split("\n").filter((l) => l.startsWith("## ")).length, 2, "two headings");
  assert.ok(!agents.startsWith("## "), "text before the first heading");
  assert.ok(!/@\S/.test(agents), "AGENTS.md imports nothing");
  assert.deepEqual(claude.split("\n"), ["Synthetic Claude wrapper.", "@AGENTS.md", ""], "one own line, then the import");
  assert.equal(bytes(agents + claude), (agents + claude).length, "ASCII only, so bytes equal characters");
});

test("AC-3310-3: heading, preamble and wrapper rows reconcile with the expanded instruction count for both targets", () => {
  const hand = handCount();
  assert.deepEqual(hand, { core: [30, 19, 26], wrapper: 27, codex: 75, claude: 102 }, "hand count agrees with the README");

  const report = JSON.parse(run("section-bytes.mjs", ["--json", "--root", ROOT]));
  const rows = (target) => report.targets.find((t) => t.target === target);
  const core = [
    ["preamble", "preamble (before the first heading)", hand.core[0]],
    ["section", "## First", hand.core[1]],
    ["section", "## Second", hand.core[2]],
  ];
  const codex = rows("codex");
  const claude = rows("claude-code");
  assert.deepEqual(codex.rows.map((r) => [r.part, r.label, r.bytes]), core);
  assert.deepEqual(claude.rows.map((r) => [r.part, r.label, r.bytes]), [
    ...core,
    ["wrapper", "import wrapper (CLAUDE.md around its @AGENTS.md import)", hand.wrapper],
  ]);
  assert.equal(codex.bytes, hand.codex);
  assert.equal(claude.bytes, hand.claude);
  for (const t of [codex, claude]) assert.equal(t.rows.reduce((s, r) => s + r.bytes, 0), t.bytes, `${t.target} rows sum to its total`);

  // The same root measured by context-size.mjs: its instructions part is the total the rows reconcile with.
  const size = JSON.parse(run("context-size.mjs", ["--json", "--root", ROOT]));
  const instructions = (target) => size.targets.find((t) => t.target === target).parts.find((p) => p.part === "instructions").bytes;
  assert.equal(instructions("codex"), hand.codex);
  assert.equal(instructions("claude-code"), hand.claude);

  const text = run("section-bytes.mjs", ["--root", ROOT]);
  assert.doesNotMatch(text, /Synthetic|One line|Two lines/, "headings and counts only, never file text");
  assert.equal(text, read("expected.txt"), "expected.txt is the current output");
});

test("the README's copyable commands are the ones the tests run", () => {
  const readme = read("README.md");
  assert.ok(readme.includes(`node scripts/lean/section-bytes.mjs --root ${ROOT}`));
  assert.ok(readme.includes(`node scripts/lean/context-size.mjs --root ${ROOT}`));
});
