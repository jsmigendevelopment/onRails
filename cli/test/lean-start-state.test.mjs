// Tests for the docs/state.md startup excerpt (#2739, slice 5): the SessionStart hook prints it on both targets, so it
// keeps the three exit measures and the #1228 pointer, and moves finished work and old links to docs/state-history.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { hookText, measureTarget, TARGETS } from "../../scripts/lean/context-size.mjs";
import { put, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const STATE = readFileSync(`${ROOT}docs/state.md`, "utf8");
const HISTORY = readFileSync(`${ROOT}docs/state-history.md`, "utf8");

// docs/state.md on aimain before #2739, the "without this edit" side of the pair.
const BEFORE = `# State

Goal: Lean core ([milestone 12](https://github.com/jsmigendevelopment/onRails/milestone/12)). Cut what onRails loads before the first turn and keep only rules that hold.

- **Context:** 40% under the baseline, so at most 8,958 B per target (\`docs/lean-core.md\`). Measure: \`node scripts/lean/context-size.mjs --json\`.
- **Compliance:** each kept rule shows measured compliance (#2482).
- **Throughput:** compare two 24-hour windows, before and after: merges per hour and fix rounds per PR (\`scripts/lean/matched-days.mjs\`).
- **Work:** #2480 removes the code generators. #2481 classifies every rule, skill and \`AGENTS.md\` section: keep, enforce or cut. #2482 enforces the needed-but-ignored rules and proves they hold.
- **Scope:** the [December 18 scope change](https://github.com/jsmigendevelopment/onRails/issues/1228#issuecomment-7841609924) replaces the generator plan. No new generator work.
- Live queue and handoffs: #1228. Earlier state, including the generator MVP: \`docs/state-history.md\`.

## Waiting on you

The live list is on #1228.
`;

/** A scratch kit whose hooks run session-start on both targets, with `state` as its docs/state.md. */
function kit(state) {
  const root = tmp("onrails-start-state-");
  put(root, "AGENTS.md", "# Kit rules\n");
  put(root, "CLAUDE.md", "@AGENTS.md\n");
  put(root, ".claude/settings.json", '{"hooks":{"SessionStart":[{"command":"node .claude/hooks/session-start.mjs"}]}}\n');
  put(root, ".codex/hooks.json", '{"SessionStart":[{"command":"node .claude/hooks/session-start.mjs"}]}\n');
  put(root, "docs/state.md", state);
  return root;
}

const hookBytes = (root, target) => measureTarget(root, target).parts.find((p) => p.part === "hook").bytes;

test("AC-12182001-1: WHEN the same checkout is measured with and without this edit THEN docs/state.md contributes fewer UTF-8 bytes to startup on each host", () => {
  const before = kit(BEFORE);
  const after = kit(STATE);
  const targets = Object.keys(TARGETS);
  assert.deepEqual(targets, ["claude-code", "codex"]);
  for (const target of targets) {
    const [was, now] = [hookBytes(before, target), hookBytes(after, target)];
    assert.ok(was > 0 && now > 0, `${target} runs the hook in both kits`);
    assert.ok(now < was, `${target}: ${now} B after is not under ${was} B before`);
  }
  // A saving on one host only would leave the other unchanged: both drop by the same amount.
  const saved = targets.map((t) => hookBytes(before, t) - hookBytes(after, t));
  assert.equal(new Set(saved).size, 1, `uneven savings ${saved}`);
});

test("AC-12182001-2: WHEN the revised docs/state.md is read THEN it still includes the 8,958 B target, both 24-hour windows and the channel pointer", () => {
  const excerpt = hookText(ROOT, TARGETS.codex.hooks);
  for (const text of [STATE, excerpt]) {
    assert.match(text, /^Goal: Lean core \(milestone 12\)/m);
    assert.match(text, /at most 8,958 B per target/);
    assert.match(text, /`node scripts\/lean\/context-size\.mjs --json`/);
    assert.match(text, /measured compliance \(#2482\)/);
    assert.match(text, /two 24-hour windows, before and after/);
    assert.match(text, /Live queue and handoffs: #1228\./);
    assert.match(text, /^## Waiting on you\n\nThe live list is on #1228\./m);
  }
  for (const file of ["docs/lean-core.md", "scripts/lean/context-size.mjs", "scripts/lean/matched-days.mjs"]) {
    assert.ok(STATE.includes(file) && existsSync(`${ROOT}${file}`), `${file} is named and exists`);
  }
});

test("finished work and old links leave the excerpt and are kept in docs/state-history.md", () => {
  for (const moved of ["#2480 removes the code generators", "issues/1228#issuecomment-7841609924", "milestone/12)"]) {
    assert.ok(!STATE.includes(moved), `${moved} is still in docs/state.md`);
    assert.ok(HISTORY.includes(moved), `${moved} is missing from docs/state-history.md`);
  }
});
