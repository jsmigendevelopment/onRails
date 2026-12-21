// #3893 slice 3: the qa description is shorter, so both hosts load fewer bytes before the first turn. Measured with
// scripts/lean/context-size.mjs on two copies of this checkout's startup files that differ only in that one line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TARGETS, expand, measureAll } from "../../scripts/lean/context-size.mjs";
import { description } from "../../scripts/skill-descriptions.mjs";
import { tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const COPIES = [".agents/skills/qa/SKILL.md", ".claude/skills/qa/SKILL.md"];
const OLD = 'Use to check a change in a real browser ("test it in the browser", "check the preview", "smoke test").';
// One quoted example per distinct use: a real browser test, a preview check, a smoke test.
const QUOTES = ['"test it in the browser"', '"check the preview"', '"smoke test"'];

const bytes = (text) => Buffer.byteLength(text, "utf8");

function copy(root, file) {
  const from = join(REPO, file);
  if (!existsSync(from)) return;
  mkdirSync(dirname(join(root, file)), { recursive: true });
  copyFileSync(from, join(root, file));
}

/** A root holding what context-size.mjs reads for both hosts, copied from this checkout, the qa line set to `qa`. */
function startupRoot(qa) {
  const root = tmp("onrails-trigger-size-qa-");
  for (const spec of Object.values(TARGETS)) {
    for (const file of expand(REPO, spec.instructions).files) copy(root, file);
    copy(root, spec.hooks);
    for (const entry of readdirSync(join(REPO, spec.skills), { withFileTypes: true })) {
      if (entry.isDirectory()) copy(root, join(spec.skills, entry.name, "SKILL.md"));
    }
  }
  copy(root, "docs/state.md");
  for (const file of COPIES) {
    const path = join(root, file);
    writeFileSync(path, readFileSync(path, "utf8").replace(/^description: .*$/m, `description: ${qa}`));
  }
  return root;
}

const current = () => description(readFileSync(join(REPO, COPIES[0]), "utf8"));

test("AC-12282100-5: both copies carry the same shorter qa description, keeping one quote per distinct use", () => {
  assert.equal(bytes(OLD), 102);
  const [codex, claude] = COPIES.map((file) => description(readFileSync(join(REPO, file), "utf8")));
  assert.equal(claude, codex, "the Claude Code copy must match the Codex master");
  assert.notEqual(codex, OLD);
  assert.ok(bytes(codex) < bytes(OLD), `new description is ${bytes(codex)} B, not under ${bytes(OLD)} B`);
  for (const quote of QUOTES) assert.ok(codex.includes(quote), `keeps ${quote}`);
});

test("AC-12282100-5: WHEN the startup measurement compares the old and new qa descriptions THEN both hosts load fewer bytes", () => {
  const saved = bytes(OLD) - bytes(current());
  const before = measureAll(startupRoot(OLD)).targets;
  const after = measureAll(startupRoot(current())).targets;
  assert.deepEqual(after.map((t) => t.target), ["claude-code", "codex"]);
  for (const [i, t] of after.entries()) {
    assert.equal(before[i].target, t.target);
    assert.equal(before[i].bytes - t.bytes, saved, `${t.target} saves the description's ${saved} B`);
    assert.ok(t.bytes < before[i].bytes, `${t.target} loads fewer bytes`);
  }
});
