// #2667: scripts/lean/hook-cost.mjs splits each target's SessionStart hook into fixed text and the state excerpt.
// Synthetic repos only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { LABEL } from "../../scripts/lean/hook-cost.mjs";
import { measureTarget } from "../../scripts/lean/context-size.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/hook-cost.mjs", import.meta.url));

// Claude Code runs the hook; Codex has no hook config. The excerpt "# State\n\nGoal: café" is 19 characters and
// 20 UTF-8 bytes. The fixed text (header, blank line, "### docs/state.md", blank line, footer, and their 5 LFs plus the
// last one) is 162 bytes, so the hook is 182 bytes in all.
function fixture() {
  const root = tmp("onrails-hook-cost-");
  put(root, ".claude/settings.json", JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command: "node .claude/hooks/session-start.mjs" }] }] } }));
  put(root, "docs/state.md", "# State\n\nGoal: café\n");
  return root;
}

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

test("AC-2667-1: WHEN one target loads a multibyte state excerpt and the other has no hook THEN the first splits into fixed + excerpt bytes and the second totals zero", () => {
  const root = fixture();
  const out = run("--json", "--root", root);
  assert.equal(out.status, 0, out.stderr);
  const report = JSON.parse(out.stdout);
  assert.equal(report.label, LABEL);
  assert.deepEqual(report.targets, [
    {
      target: "claude-code",
      hooks: ".claude/settings.json",
      fixed: { bytes: 162, tokens: 41 },
      excerpt: { bytes: 20, tokens: 5 },
      total: { bytes: 182, tokens: 46 },
    },
    {
      target: "codex",
      hooks: ".codex/hooks.json",
      fixed: { bytes: 0, tokens: 0 },
      excerpt: { bytes: 0, tokens: 0 },
      total: { bytes: 0, tokens: 0 },
    },
  ]);
  // Not a global average: the sums equal the one target that has a hook.
  assert.deepEqual(report.totals, { fixed: { bytes: 162, tokens: 41 }, excerpt: { bytes: 20, tokens: 5 }, total: { bytes: 182, tokens: 46 } });
  for (const t of report.targets) {
    const hookPart = measureTarget(root, t.target).parts.find((p) => p.part === "hook");
    assert.equal(t.total.bytes, hookPart.bytes, `${t.target}: the split adds up to context-size's hook part`);
  }
});

test("WHEN the report prints as text THEN it holds the counts per target and never the excerpt's text", () => {
  const out = run("--root", fixture());
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /\| claude-code \| \.claude\/settings\.json \| 162 \| 20 \| 182 \|/);
  assert.match(out.stdout, /\| codex \| \.codex\/hooks\.json \| 0 \| 0 \| 0 \|/);
  assert.match(out.stdout, /\| all \| \| 162 \| 20 \| 182 \|/);
  assert.doesNotMatch(out.stdout, /café|Goal/);
});

test("WHEN the hook runs but docs/state.md is missing THEN the excerpt is zero and the header counts as fixed", () => {
  const root = tmp("onrails-hook-cost-nostate-");
  put(root, ".codex/hooks.json", JSON.stringify({ SessionStart: "node .claude/hooks/session-start.mjs" }));
  const out = run("--json", "--root", root);
  assert.equal(out.status, 0, out.stderr);
  const codex = JSON.parse(out.stdout).targets.find((t) => t.target === "codex");
  assert.deepEqual(codex.excerpt, { bytes: 0, tokens: 0 });
  assert.equal(codex.fixed.bytes, measureTarget(root, "codex").parts.find((p) => p.part === "hook").bytes);
  assert.ok(codex.fixed.bytes > 0);
});

test("WHEN an argument is unknown THEN the script prints its usage and exits 2", () => {
  for (const args of [["--root"], ["--verbose"]]) {
    const out = run(...args);
    assert.equal(out.status, 2, args.join(" "));
    assert.match(out.stderr, /usage: hook-cost\.mjs/);
  }
});
