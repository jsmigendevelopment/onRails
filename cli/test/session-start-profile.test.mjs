// #1144: the session-start hook says "defaults to confirm" only when the project profile sets defaults.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { safeEnv, tmp } from "./helpers.mjs";
import { HOOK } from "./latest-fakes.mjs";

function hookOutput(profile) {
  const dir = tmp("onrails-ss-");
  mkdirSync(join(dir, "docs"));
  writeFileSync(join(dir, "docs/profile.toml"), profile);
  const r = spawnSync(process.execPath, [HOOK], { cwd: dir, encoding: "utf8", env: { ...safeEnv(), CLAUDE_PROJECT_DIR: dir } });
  assert.equal(r.status, 0);
  return r.stdout;
}

test("AC-1144-1: WHEN docs/profile.toml holds only [identity] THEN the hook does not say 'defaults to confirm'", () => {
  const out = hookOutput('[identity]\nrepository = "owner/repo"\n');
  assert.doesNotMatch(out, /defaults to confirm/);
  assert.match(out, /Profile: docs\/profile\.toml/);
});

test("AC-1144-2: WHEN it sets [defaults] THEN the line stays as today", () => {
  const out = hookOutput('[identity]\nrepository = "owner/repo"\n\n[defaults]\nautomation = "full"\n');
  assert.match(out, /- Profile: docs\/profile\.toml \(defaults to confirm, not ask\)/);
});
