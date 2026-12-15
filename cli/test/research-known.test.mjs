import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const root = fileURLToPath(new URL("../../.agents/skills/", import.meta.url));
const script = join(root, "research/scripts/known.mjs");
const skill = readFileSync(join(root, "research/SKILL.md"), "utf8").replaceAll("\r\n", "\n");
const template = readFileSync(join(root, "idea/templates/research.md"), "utf8").replaceAll("\r\n", "\n");

function project(files) {
  const dir = mkdtempSync(join(tmpdir(), "known-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: safeEnv() });
const table = (row) => `| # | Date | Decision |\n|---|---|---|\n${row}\n`;

test("AC-2273-1: WHEN a decision file and a table row exist THEN both are listed with their text", () => {
  const dir = project({
    "docs/decisions/1228-1.md": "# Decision 1228-1\n\n- **Date:** 2026-12-01\n- **Decision:** Use SQLite.\n- **Why:** small.\n",
    "docs/decisions.md": table("| 3 | 2026-11-25 | Ship weekly. | A; B | why | person |"),
  });
  const out = run(dir);
  assert.equal(out.status, 0);
  assert.equal(out.stdout, "## KNOWN\n- decision 1228-1: Use SQLite.\n- decision 3: Ship weekly.\n");
});

test("AC-2273-2: WHEN only vision and stack exist THEN those two are listed with their first heading", () => {
  const dir = project({ "docs/vision.md": "intro\n# The Vision\n## Later\n", "docs/stack.md": "## Stack choices\n" });
  assert.equal(run(dir).stdout, "## KNOWN\n- docs/vision.md: The Vision\n- docs/stack.md: Stack choices\n");
});

test("AC-2273-3: WHEN there is no docs folder THEN it prints none yet and exits 0", () => {
  const out = run(project({}));
  assert.equal(out.status, 0);
  assert.equal(out.stdout, "## KNOWN\n- none yet\n");
});

test("AC-2273-4: WHEN text holds control, format or direction characters THEN they are shown escaped", () => {
  const dir = project({
    "docs/decisions/1228-1.md": "- **Decision:** a‮b\u0007c​d\n",
    "docs/vision.md": "# Hi⁦x\n",
  });
  const out = run(dir).stdout;
  assert.match(out, /- decision 1228-1: a\\u\{202E\}b\\u\{7\}c\\u\{200B\}d\n/);
  assert.match(out, /- docs\/vision\.md: Hi\\u\{2066\}x\n/);
  assert.doesNotMatch(out, /[‮\u0007​⁦]/);
});

test("AC-2273-5: WHEN step 2 commits the brief THEN it includes known.mjs's output as the KNOWN list", () => {
  const step = skill.split(/\n(?=2\. \*\*Run it in its own thread)/)[1].split(/\n(?=3\. )/)[0];
  assert.match(step, /KNOWN list: the output of `node \.agents\/skills\/research\/scripts\/known\.mjs <project dir>`/);
});

test("AC-2273-6: WHEN step 3 and the template's Summary describe the synthesis THEN both say report only what's new", () => {
  const step = skill.split(/\n(?=3\. \*\*Write the dossier)/)[1].split(/\n(?=4\. )/)[0];
  assert.match(step, /Report only what's new against the brief's KNOWN list/);
  const summary = template.split(/^## Summary\n/m)[1].split(/^## /m)[0];
  assert.match(summary, /Report only what's new against the brief's KNOWN list/);
});

test("AC-2273-7: WHEN the path is missing, not a folder or extra arguments are given THEN it exits 2 with a reason", () => {
  const dir = project({});
  for (const args of [[], [join(dir, "nope")], [dir, "extra"]]) {
    const out = run(...args);
    assert.equal(out.status, 2);
    assert.match(out.stderr, /^Usage: node known\.mjs <project-dir>/);
  }
});
