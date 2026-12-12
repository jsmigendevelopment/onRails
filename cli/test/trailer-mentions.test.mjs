// #1898: the kit no longer describes the Agent-Model / Agent-Effort commit trailers as required (decision 1879-1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { walk } from "../src/files.mjs";
import { fileProblem } from "../../.agents/skills/coordinate/scripts/decision-signoff.mjs";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const KIT = "plugin/cli/kit/files/core/";

test("AC-1898-1: WHEN AGENTS.md and its kit copy are read THEN neither says commits must carry Agent-Model or Agent-Effort, and both still say the hooks refuse an AI credit line", () => {
  for (const path of ["AGENTS.md", `${KIT}AGENTS.md`]) {
    const text = read(path);
    assert.doesNotMatch(text, /Agent-Model|Agent-Effort/, path);
    const hooks = text.split("\n").find((line) => line.startsWith("- **Hooks enforce**")) ?? "";
    assert.match(hooks, /a commit carries no AI credit line;/, path);
  }
});

test("AC-1898-2: WHEN .codex/config.toml and its kit copy are read THEN no comment describes a trailer rule", () => {
  for (const path of [".codex/config.toml", `${KIT}.codex/config.toml`]) {
    const comments = read(path).split("\n").filter((line) => line.trimStart().startsWith("#"));
    assert.ok(comments.length > 0, `${path} still has its comments`);
    for (const line of comments) assert.doesNotMatch(line, /trailer|Agent-Model|Agent-Effort/i, `${path}: ${line}`);
  }
});

test("AC-1898-3: WHEN docs/decisions/1879-1.md is read THEN its originator is person, it quotes item 9, and it replaces decision 1796-1's trailer rule", () => {
  const path = "docs/decisions/1879-1.md";
  assert.ok(existsSync(new URL(path, root)), `${path} exists`);
  const text = read(path);
  assert.ok(text.split("\n").includes("- **Originator:** person"));
  assert.match(text, /Item 9 read: "onRails: stop its commit hook requiring the AI model and effort lines\. The check that blocks AI credit lines stays\."/);
  assert.match(text, /Replaces decision 1796-1 for its trailer rule only/);
  assert.equal(fileProblem(text), null);
});

test("AC-1898-4: WHEN the kit's scripts and hooks are searched THEN none reads ONRAILS_AGENT, so the Codex setting that set it is gone", () => {
  for (const dir of [".agents", ".claude/hooks", ".codex", "cli/src"]) {
    for (const file of walk(fileURLToPath(new URL(dir, root)))) {
      assert.doesNotMatch(read(`${dir}/${file}`), /ONRAILS_AGENT/, `${dir}/${file}`);
    }
  }
  assert.doesNotMatch(read(`${KIT}.codex/config.toml`), /ONRAILS_AGENT|shell_environment_policy/);
});
