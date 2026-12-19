// Tests for scripts/lean/bundled-context.mjs (#3014 slice 3): startup bytes of a source tree and a bundled kit tree,
// each measured by context-size.mjs on its own root. Inline synthetic fixtures only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { compare, components } from "../../scripts/lean/bundled-context.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/bundled-context.mjs", import.meta.url));
const HOOKS = JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ command: "node .claude/hooks/session-start.mjs" }] }] } });
const SKILL = "---\nname: build\ndescription: Use when building one issue.\n---\n";

/** A miniature kit tree: both targets' instruction files, one skill each, hook configs and a state file. */
function tree(prefix, agents, { omit = [] } = {}) {
  const dir = tmp(prefix);
  const files = {
    "AGENTS.md": agents,
    "CLAUDE.md": "@AGENTS.md\n",
    ".claude/skills/build/SKILL.md": SKILL,
    ".agents/skills/build/SKILL.md": SKILL,
    ".claude/settings.json": HOOKS,
    ".codex/hooks.json": HOOKS,
    "docs/state.md": "# State\n\nGoal: tests.\n",
  };
  for (const [path, text] of Object.entries(files)) if (!omit.includes(path)) put(dir, path, text);
  return dir;
}

const byTarget = (report) => Object.fromEntries(report.targets.map((t) => [t.target, t]));
const part = (t, name) => t.parts.find((p) => p.part === name);

test("AC-12191303-1: WHEN the source has shorter instructions than its bundled copy THEN the result shows the savings still missing from the copy for each host", () => {
  const source = tree("onrails-bc-src-", "# Rules\nShort.\n");
  const bundle = tree("onrails-bc-kit-", "# Rules\nShort, but with 30 more bytes added.\n");
  const extra = Buffer.byteLength("# Rules\nShort, but with 30 more bytes added.\n") - Buffer.byteLength("# Rules\nShort.\n");
  const report = compare(source, bundle);
  assert.equal(report.complete, true);
  for (const t of report.targets) {
    assert.equal(t.status, "differs", t.target);
    assert.equal(part(t, "instructions").difference, extra, t.target);
    assert.equal(part(t, "skills").difference, 0, t.target);
    assert.equal(part(t, "hook").difference, 0, t.target);
    assert.equal(t.difference, extra, t.target);
    assert.equal(t.savingsMissing, extra, t.target);
    // Each root is measured on its own: the two totals differ, so source was not measured twice.
    assert.equal(t.bundleBytes - t.sourceBytes, extra, t.target);
  }
  const { "claude-code": claude, codex } = byTarget(report);
  assert.equal(claude.sourceBytes, codex.sourceBytes + 1, "CLAUDE.md's @import line adds one newline on Claude Code");

  const out = spawnSync(process.execPath, [SCRIPT, "--source", source, "--bundle", bundle], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, new RegExp(`claude-code: differs[\\s\\S]*stale: the bundle lacks ${extra} B`));
  assert.match(out.stdout, new RegExp(`codex: differs[\\s\\S]*stale: the bundle lacks ${extra} B`));
  assert.match(out.stdout, /not proof of what an install supplies/);
});

test("identical trees compare as the same, with no missing savings", () => {
  const report = compare(tree("onrails-bc-a-", "# Rules\n"), tree("onrails-bc-b-", "# Rules\n"));
  assert.deepEqual(report.targets.map((t) => [t.target, t.status, t.difference, t.savingsMissing]),
    [["claude-code", "same", 0, 0], ["codex", "same", 0, 0]]);
});

test("AC-12191303-2: WHEN an expected startup component is absent THEN the report marks its comparison incomplete", () => {
  const source = tree("onrails-bc-src-", "# Rules\n");
  const bundle = tree("onrails-bc-kit-", "# Rules\n", { omit: [".codex/hooks.json"] });
  const { "claude-code": claude, codex } = byTarget(compare(source, bundle));

  // The bundle's codex hook measures 0 B, which would look like 700-odd bytes of savings: it must not count.
  assert.equal(part(codex, "hook").bundleBytes, 0);
  assert.equal(codex.status, "incomplete");
  assert.equal(codex.complete, false);
  assert.equal(part(codex, "hook").difference, null);
  assert.deepEqual(part(codex, "hook").missingFromBundle, [".codex/hooks.json"]);
  assert.equal(codex.difference, null);
  assert.equal(codex.savingsMissing, 0);
  // The parts that are present in both trees still compare.
  assert.equal(part(codex, "instructions").difference, 0);
  // The other host has its own hook config and stays complete.
  assert.equal(claude.status, "same");

  const out = spawnSync(process.execPath, [SCRIPT, "--source", source, "--bundle", bundle, "--json"], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 1, "an incomplete comparison exits 1");
  assert.equal(JSON.parse(out.stdout).complete, false);
});

test("a component absent from the source, or an @import absent from one tree, is never read from the other tree", () => {
  const source = tree("onrails-bc-src-", "# Rules\n", { omit: ["docs/state.md"] });
  const bundle = tree("onrails-bc-kit-", "# Rules\n@extra.md\n");
  put(bundle, "extra.md", "Extra imported rules.\n");
  const found = components(source, bundle, "codex");
  assert.deepEqual(found.hook.missingFromSource, ["docs/state.md"]);
  assert.deepEqual(found.instructions.missingFromSource, ["extra.md"]);
  assert.deepEqual(found.instructions.missingFromBundle, []);

  const out = spawnSync(process.execPath, [SCRIPT, "--source", source, "--bundle", bundle], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 1);
  assert.match(out.stdout, /incomplete hook: absent from source: docs\/state\.md/);
  assert.match(out.stdout, /incomplete instructions: absent from source: extra\.md/);
  assert.match(out.stdout, /Comparison incomplete/);
});

test("bad arguments exit 2 with the usage line", () => {
  for (const args of [["--source"], ["--bundle", "--json"], ["--nope"]]) {
    const out = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
    assert.equal(out.status, 2, args.join(" "));
    assert.match(out.stderr, /usage: bundled-context\.mjs/);
  }
});
