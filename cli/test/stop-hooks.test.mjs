import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// A run that answers in a fixed JSON schema can end its turn past a blocking Stop or SubagentStop hook (#4167),
// so no required check may live there. Every onRails check is a PreToolUse hook; Stop only sends the async ping.
const root = fileURLToPath(new URL("../../", import.meta.url));
const configs = [".claude/settings.json", ".codex/hooks.json",
  "plugin/cli/kit/files/core/.claude/settings.json", "plugin/cli/kit/files/core/.codex/hooks.json"];
const ENDING = ["Stop", "SubagentStop"];

function endingHooks(path) {
  const { hooks = {} } = JSON.parse(readFileSync(root + path, "utf8"));
  return ENDING.flatMap((event) => (hooks[event] ?? []).flatMap((group) => group.hooks.map((hook) => ({ event, hook }))));
}

test("4167: no Stop or SubagentStop hook enforces a check", () => {
  for (const path of configs) {
    for (const { event, hook } of endingHooks(path)) {
      assert.match(hook.command, /\.claude\/hooks\/notify\.mjs"?$/, `${path} ${event} runs only the notification`);
      assert.equal(hook.async, true, `${path} ${event} hook is async, so it can never block an ending`);
    }
  }
});
