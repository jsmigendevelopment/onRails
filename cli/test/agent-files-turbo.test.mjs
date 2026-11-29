// Tests for #889: `turbo.json` and any file under a `scripts/suspicious/` folder are check files for the
// agent-file guard, so a pull request that changes them needs the weakening review. The match only grows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CHECK_FILES, decide } from "../../.agents/skills/coordinate/scripts/agent-files.mjs";

const NEW_MATCHES = [
  "turbo.json",
  "Turbo.JSON",
  "apps/web/turbo.json",
  "stacks/monorepo-expo/turbo.json",
  "stacks/tanstack-start/scripts/suspicious/rules.ts",
  "apps/web/scripts/suspicious/rules-shell.ts",
  "scripts/suspicious/a/b/deep.ts",
  "Scripts/Suspicious/rules.ts",
];

// A sample of what the gate already matched on main before #889: each must still match.
const OLD_MATCHES = [
  ".mcp.json", "eslint.config.js", ".eslintrc.json", "knip.json", "lefthook.yml", "tsconfig.json", "vitest.config.ts",
  "package.json5", ".npmrc", "pnpm-workspace.yaml", ".gitattributes", "Makefile", "go.work", "tools/lint.mod", ".semgrep/rules.yml",
  "scripts/budgets/js.json", "scripts/checks/a.mjs", "scripts/lint/x.mjs", "scripts/pr/size.mjs", "scripts/migrations/m.mjs",
  "scripts/check-web-scan.mjs", "apps/web/scripts/check-suspicious.ts", "stacks/tanstack-start/scripts/check-install-scripts.ts",
];

const NOT_MATCHES = ["turbo.json.md", "my-turbo.json", "turbo.jsonc", "turbo/notes.json", "scripts/suspicious-notes.md",
  "scripts/suspicious.ts", "scripts/suspicious", "docs/suspicious/rules.ts", "scripts/deploy.mjs"];

test("AC-889-1: WHEN a pull request changes turbo.json or a file under scripts/suspicious/ at any depth THEN CHECK_FILES matches it", () => {
  for (const path of NEW_MATCHES) assert.ok(CHECK_FILES.test(path), path);
});

test("AC-889-1: decide asks for the weakening review when only turbo.json or a suspicious rule file changed", () => {
  for (const path of ["turbo.json", "stacks/tanstack-start/scripts/suspicious/rules.ts"]) {
    const r = decide({ changed: [path], packages: {}, stack: "## Automation level\n\n- **Level:** recommended\n" });
    assert.equal(r.pass, false, path);
    assert.match(r.why, /human-approved/);
  }
});

test("AC-889-1: every path the gate matched before still matches (it catches more, never less)", () => {
  for (const path of OLD_MATCHES) assert.ok(CHECK_FILES.test(path), path);
});

test("AC-889-2: WHEN a pull request changes a look-alike name THEN CHECK_FILES does not match it", () => {
  for (const path of NOT_MATCHES) assert.equal(CHECK_FILES.test(path), false, path);
});
