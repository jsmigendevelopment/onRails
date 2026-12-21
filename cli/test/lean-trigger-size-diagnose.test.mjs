// #3893 slice 2: the diagnose description is shorter on both hosts, measured with the startup measurement itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { measureAll } from "../../scripts/lean/context-size.mjs";
import { description } from "../../scripts/skill-descriptions.mjs";
import { tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const HOSTS = [".agents/skills", ".claude/skills"];
const READ = ["AGENTS.md", "CLAUDE.md", ".agents/skills", ".claude/skills", ".claude/settings.json", ".codex/hooks.json", "docs/state.md"];
// The diagnose description on aimain 731cd7eb, the same on both hosts: 131 UTF-8 bytes.
const BEFORE = `Use when something is broken, failing or slow and the cause isn't known ("debug this", "this test keeps failing", "it got slower").`;
// One quoted example per distinct use: an unexplained failure, a broken check, a slowdown.
const EXAMPLES = ['"debug this"', '"this test keeps failing"', '"it got slower"'];

const skillFile = (root, host) => join(root, host, "diagnose", "SKILL.md");
const read = (root, host) => description(readFileSync(skillFile(root, host), "utf8"));
const totals = (report) => Object.fromEntries(report.targets.map((t) => [t.target, t.bytes]));

function copyOfRepo() {
  const root = tmp("onrails-trigger-size-diagnose-");
  for (const path of READ) if (existsSync(join(REPO, path))) cpSync(join(REPO, path), join(root, path), { recursive: true });
  return root;
}

test("AC-12282100-3: WHEN the startup measurement compares the old and new diagnose descriptions on otherwise identical files THEN both hosts load fewer bytes", () => {
  assert.equal(Buffer.byteLength(BEFORE, "utf8"), 131);
  const after = copyOfRepo();
  const before = copyOfRepo();
  for (const host of HOSTS) {
    const file = skillFile(before, host);
    const text = readFileSync(file, "utf8");
    const current = read(before, host);
    assert.ok(text.includes(`description: ${current}\n`), `${host} has a one-line description`);
    writeFileSync(file, text.replace(`description: ${current}\n`, `description: ${BEFORE}\n`));
  }
  const old = totals(measureAll(before));
  const now = totals(measureAll(after));
  assert.deepEqual(Object.keys(now), ["claude-code", "codex"]);
  const saved = Buffer.byteLength(BEFORE, "utf8") - Buffer.byteLength(read(REPO, ".agents/skills"), "utf8");
  assert.ok(saved > 0, "the new description is shorter");
  for (const target of Object.keys(now)) assert.equal(old[target] - now[target], saved, `${target}: ${old[target]} B before, ${now[target]} B after`);
});

test("AC-12282100-3: WHEN either host's copy is read THEN it matches the master and keeps one example per distinct use", () => {
  const master = read(REPO, ".agents/skills");
  assert.notEqual(master, BEFORE);
  assert.match(master, /^Use when /);
  for (const example of EXAMPLES) assert.ok(master.includes(example), `keeps ${example}`);
  for (const host of HOSTS) assert.equal(read(REPO, host), master, `${host} loads the new text`);
});
