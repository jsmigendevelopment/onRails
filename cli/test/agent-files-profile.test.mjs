// #2277: the root docs/profile.toml is a rule file, like docs/stack.md. Once `[gates] mode` lives there (#2261), that
// one line decides whether per-PR gates block merges, so a pull request that changes it needs a weakening review.
// A profile file in a subfolder isn't counted: the loop reads only the root's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { RULE_FILES, decide } from "../../.agents/skills/coordinate/scripts/agent-files.mjs";
import { spawnSync } from "./child.mjs";
import { PERSON_ROW } from "./full-row-fakes.mjs";
import { fakeGh, safeEnv, tmp, unixOnly } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/agent-files.mjs", import.meta.url));
const HEAD = "a".repeat(40);
const FULL = "## Automation level\n\n- **Level:** full\n";
const RECOMMENDED = "## Automation level\n\n- **Level:** recommended\n";
const PASS = { body: `Weakening review: pass @ ${HEAD}`, user: { login: "owner" }, created_at: "2026-12-15T10:00:00Z", updated_at: "2026-12-15T10:00:00Z", editor: null, lastEditedAt: null };

// The gate from the session, with gh a fake that answers from a saved file list.
const P = "repos/acme/app";
const content = (text, path) => ({ type: "file", encoding: "base64", path, content: Buffer.from(text).toString("base64") });
function gate(files) {
  const fake = fakeGh(tmp("onrails-gh-"), {
    [`${P}/pulls/9`]: { head: { sha: HEAD }, base: { sha: "e".repeat(40), ref: "main" }, changed_files: files.length },
    [`${P}/pulls/9/files`]: files,
    [`${P}/issues/9/comments`]: [],
    [`${P}/issues/9/labels`]: [],
    [`${P}/contents/docs/stack.md`]: content(RECOMMENDED, "docs/stack.md"),
  });
  return spawnSync(process.execPath, [SCRIPT, "gate", "9", "--repo", "acme/app", "--head", HEAD], { cwd: tmp("onrails-gate-profile-"), encoding: "utf8", env: fake.env });
}

test("AC-2277-1: WHEN a pull request changes the root docs/profile.toml THEN agent-files.mjs gate lists it and exits 1 without a weakening pass", unixOnly, () => {
  const r = gate([{ filename: "docs/profile.toml", status: "modified" }]);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /^docs\/profile\.toml$/m);
  const other = gate([{ filename: "docs/notes.md", status: "modified" }]);
  assert.equal(other.status, 0, `a file that isn't a rule file still passes: ${other.stderr}`);
});

test("AC-2277-1: the script on Full: a saved file list with docs/profile.toml exits 1 with no weakening pass, and 0 with a writer's pass at the head", () => {
  const dir = tmp("onrails-agent-files-profile-");
  const file = (name, text) => (writeFileSync(join(dir, name), text), join(dir, name));
  const args = (comments) => ["--files", file("files.json", JSON.stringify([{ filename: "docs/profile.toml", status: "modified" }])), "--stack", file("stack.md", FULL),
    "--decisions", file("decisions.json", JSON.stringify({ "docs/decisions.md": PERSON_ROW })), "--comments", file("comments.json", JSON.stringify(comments)),
    "--head", HEAD, "--trusted", "owner"];
  const run = (a) => spawnSync(process.execPath, [SCRIPT, ...a], { encoding: "utf8", env: safeEnv() });
  const none = run(args([]));
  assert.equal(none.status, 1, none.stdout);
  assert.match(none.stderr, /docs\/profile\.toml/);
  const passed = run(args([PASS]));
  assert.equal(passed.status, 0, passed.stderr);
});

test("#2277: the root profile counts in any case, and one in a subfolder doesn't", () => {
  for (const path of ["docs/profile.toml", "Docs/Profile.TOML", "DOCS/PROFILE.toml"]) {
    assert.ok(RULE_FILES.test(path), path);
    assert.equal(decide({ changed: [path], stack: RECOMMENDED }).pass, false, path);
  }
  for (const path of ["apps/x/docs/profile.toml", "docs/profile.toml.bak", "docs/profile.tomlx", "docs/profile-notes.toml", "profile.toml", "docs/sub/profile.toml"]) {
    assert.equal(RULE_FILES.test(path), false, path);
    assert.equal(decide({ changed: [path], stack: RECOMMENDED }).pass, true, path);
  }
});

test("#2277: every path the rule pattern matched before still matches", () => {
  for (const path of ["docs/stack.md", "Docs/Stack.md", ".github/workflows/x.yml", ".github", ".agents/skills/x/SKILL.md", "apps/web/.claude/settings.json",
    "sub/.codex/config.toml", "a/b/.codex", "AGENTS.md", "AGENTS.override.md", "CLAUDE.local.md", "GEMINI.md", "src/AGENTS.md", ".gitmodules", "vendor/.gitmodules"]) {
    assert.ok(RULE_FILES.test(path), path);
  }
  for (const path of ["apps/web/docs/stack.md", "docs/stack.mdx", "apps/web/.github/notes.md", "src/my.claude/x.ts"]) {
    assert.equal(RULE_FILES.test(path), false, path);
  }
});
