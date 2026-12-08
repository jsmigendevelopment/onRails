// #1605: the gate's TAP-folder fix edits gate.mjs and gate-tests.mjs, which have synced copies under .claude/skills/
// and in the bundled plugin. This keeps every copy matching its source.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("AC-1605-3: WHEN the skills are synced and the bundle is checked THEN every copy matches", () => {
  for (const script of ["scripts/sync-skills.mjs", "cli/scripts/bundle.mjs"]) {
    const r = spawnSync(process.execPath, [join(root, script), "--check"], { cwd: root, encoding: "utf8", env: safeEnv() });
    assert.equal(r.status, 0, `${script}: ${r.stdout}${r.stderr}`);
  }
});
