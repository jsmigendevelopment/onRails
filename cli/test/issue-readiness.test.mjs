import assert from "node:assert/strict";
import { closeSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";

const skill = (name) => readFileSync(new URL(`../../.agents/skills/${name}/SKILL.md`, import.meta.url), "utf8");
const script = fileURLToPath(new URL("../../.agents/skills/issues/scripts/check-issue-readiness.mjs", import.meta.url));
const checks = "## Acceptance checks\n\n- [ ] `auto` AC-995-1: WHEN a visitor opens the list\n  THEN it shows their items.\n";
const scope = "## Out of scope\n\n- Editing items.\n";

test("AC-995-1: WHEN the coordinator assigns an incomplete issue THEN it writes the missing checks and fence before starting a builder", () => {
  const steps = skill("coordinate").split(/^\d+\. \*\*/m);
  const claim = steps.find((step) => step.startsWith("Claim it.")) ?? "";
  const start = steps.find((step) => step.startsWith("Start one fresh builder per issue")) ?? "";

  assert.match(claim, /check-issue-readiness\.mjs/);
  assert.match(claim, /Write the missing acceptance checks or out-of-scope line on the issue/);
  assert.match(claim, /On Full, mark the additions "AI pick, not reviewed"/);
  assert.match(claim, /Re-read the issue and run the check again/);
  assert.match(start, /Start only after the readiness check passes and the claim records the checks/);
});

test("AC-995-2: WHEN a reviewer judges a PR THEN it uses the checks recorded at build start", () => {
  const claim = skill("coordinate").split(/^\d+\. \*\*/m).find((step) => step.startsWith("Claim it.")) ?? "";
  const check = skill("pr-review").split(/^\d+\. \*\*/m).find((step) => step.startsWith("The fence:")) ?? "";

  assert.match(claim, /Copy the acceptance checks verbatim[\s\S]*into the claim before the builder starts/);
  assert.match(check, /Judge against the issue's acceptance checks as they stood when the build started/);
  assert.match(check, /Read the trusted claim for this branch/);
  assert.match(check, /Use the same checks on later review rounds/);
  assert.match(check, /Keep later edits out of this review/);
});

test("AC-995-3: WHEN a script checks an issue body THEN it names missing acceptance checks or out-of-scope text", () => {
  const dir = tmp();
  const inputFile = join(dir, "stdin");
  const errorFile = join(dir, "stderr");
  const run = (input, args = []) => {
    writeFileSync(inputFile, input);
    const stdin = openSync(inputFile, "r");
    const stderr = openSync(errorFile, "w");
    try {
      const result = spawnSync(process.execPath, [script, ...args], { stdio: [stdin, "ignore", stderr], timeout: 5000 });
      assert.ifError(result.error);
      return { status: result.status, stderr: readFileSync(errorFile, "utf8") };
    } finally {
      closeSync(stdin);
      closeSync(stderr);
    }
  };
  const cases = [
    [checks + "\n" + scope, false, false],
    [checks + "\n- **Out of scope:** Editing items.\n", false, false],
    [("```md\n" + checks + "```\n\n" + checks + "\n" + scope).replaceAll("\n", "\r\n"), false, false],
    [scope, true, false],
    [checks, false, true],
    ["", true, true],
    ["- WHEN a visitor opens the list THEN it shows their items.\n\n" + scope, true, false],
    ["- AC-995-1: WHEN THEN it shows items.\n- AC-995-2: WHEN a visitor opens the list THEN\n\n" + scope, true, false],
    ["- AC-995-1: WHEN the issue describes WHEN/THEN checks\n\n" + scope, true, false],
    ["<!--\n" + checks + "-->\n```md\n" + checks + "```\n\n" + scope, true, false],
    [scope + "- AC-995-3: WHEN an editor opens the list THEN they can edit items.\n", true, false],
    [checks + "\n## Out of scope\n\n<!-- Add exclusions here. -->\n- \n\n## Dependencies\n\nNone.\n", false, true],
  ];
  for (const [body, missingChecks, missingScope] of cases) {
    const result = run(body);
    assert.equal(result.status, Number(missingChecks || missingScope), result.stderr);
    assert.equal(/missing acceptance checks/i.test(result.stderr), missingChecks, body);
    assert.equal(/missing out-of-scope/i.test(result.stderr), missingScope, body);
  }

  const path = join(dir, "issue body.md");
  writeFileSync(path, checks + "\n" + scope);
  assert.equal(run("", [path]).status, 0);
  writeFileSync(path, checks);
  assert.match(run("", [path]).stderr, /missing out-of-scope/i);
});
