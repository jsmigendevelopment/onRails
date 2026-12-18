import assert from "node:assert/strict";
import { closeSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { coordinateText } from "./coordinate-text.mjs";

const skill = (name) => readFileSync(new URL(`../../.agents/skills/${name}/SKILL.md`, import.meta.url), "utf8");
const script = fileURLToPath(new URL("../../.agents/skills/issues/scripts/check-issue-readiness.mjs", import.meta.url));
// #2318: a ready body names a caller that keeps working, and its `auto` check names the wrong build it catches.
const keeps = "**Keeps working:** the list page for a signed-in owner.\n";
const checks = "## Acceptance checks\n\n- [ ] `auto` AC-995-1: WHEN a visitor opens the list\n  THEN it shows their items.\n"
  + "  Proof — the list route test; catches: a build that shows another user's items.\n\n" + keeps;
const scope = `${keeps}\n## Out of scope\n\n- Editing items.\n`;

test("AC-995-1: WHEN the coordinator assigns an incomplete issue THEN it writes the missing checks and fence before starting a builder", () => {
  const steps = coordinateText().split(/^\d+\. \*\*/m);
  const claim = steps.find((step) => step.startsWith("Claim it.")) ?? "";
  const start = steps.find((step) => step.startsWith("Start one fresh builder per issue")) ?? "";

  assert.match(claim, /check-issue-readiness\.mjs/);
  assert.match(claim, /Write the missing acceptance checks or out-of-scope line on the issue/);
  assert.match(claim, /On Full, mark the additions "AI pick, not reviewed"/);
  assert.match(claim, /Re-read the issue and run the check again/);
  assert.match(start, /Start only after the readiness check passes and the claim records the checks/);
});

test("AC-995-1: WHEN the Full update plan returns pr THEN readiness and a claim precede the update builder", () => {
  const text = coordinateText();
  const loop = text.slice(text.indexOf("1. **Check presence and the automation level.**"));
  const step = loop.split(/^2\. \*\*/m)[0];
  const action = step.match(/`pr`:([\s\S]*?)`wait`:/)?.[1] ?? "";

  assert.match(action, /Run step 3, including `check-issue-readiness\.mjs`/);
  assert.match(action, /Start the update builder only after the readiness check passes and the claim is recorded/);
});

test("AC-995-2: WHEN a reviewer judges a PR THEN it uses the checks recorded at build start", () => {
  const claim = coordinateText().split(/^\d+\. \*\*/m).find((step) => step.startsWith("Claim it.")) ?? "";
  const check = skill("pr-review").split(/^\d+\. \*\*/m).find((step) => step.startsWith("The fence:")) ?? "";

  assert.match(claim, /Copy the acceptance checks verbatim[\s\S]*into the claim before the builder starts/);
  assert.match(check, /Judge against the issue's acceptance checks as they stood when the build started/);
  assert.match(check, /Read the trusted claim for this branch/);
  assert.match(check, /Use the same checks on later review rounds/);
  assert.match(check, /Keep later edits out of this review/);
});

test("AC-995-2: WHEN an issue body or claim changes after build start THEN review flags the edit and uses the original revision", () => {
  const claim = coordinateText().split(/^\d+\. \*\*/m).find((step) => step.startsWith("Claim it.")) ?? "";
  const check = skill("pr-review").split(/^\d+\. \*\*/m).find((step) => step.startsWith("The fence:")) ?? "";

  assert.match(claim, /SHA-256 of the exact trusted issue body that passed readiness/);
  assert.match(claim, /Add `Issue body SHA-256: <hash>` to the claim before the builder starts/);
  assert.match(check, /`edit-data\.mjs`[^\n]*`lastEditedAt` and `editor` are both present and null/);
  assert.match(check, /Flag an edited claim[^\n]*recover the original/);
  assert.match(check, /Compare the current trusted issue body's SHA-256 to the build-start hash[^\n]*Flag a mismatch as a later issue edit[^\n]*verified build-start record/);
  assert.match(check, /hold the verdict until you can verify the build-start revision/);
});

function readinessRunner() {
  const dir = tmp();
  const inputFile = join(dir, "stdin");
  const errorFile = join(dir, "stderr");
  return (input, args = []) => {
    writeFileSync(inputFile, input);
    const stdin = openSync(inputFile, "r");
    const stderr = openSync(errorFile, "w");
    try {
      const result = spawnSync(process.execPath, [script, ...args], {
        stdio: [stdin, "ignore", stderr], env: safeEnv(), timeout: 5000,
      });
      assert.ifError(result.error);
      return { status: result.status, stderr: readFileSync(errorFile, "utf8") };
    } finally {
      closeSync(stdin);
      closeSync(stderr);
    }
  };
}

test("AC-995-3: WHEN a script checks an issue body THEN it names missing acceptance checks or out-of-scope text", () => {
  const run = readinessRunner();
  const dir = tmp();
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

test("AC-995-3: WHEN all WHEN/THEN checks are code examples THEN readiness reports missing checks", () => {
  const run = readinessRunner();
  const example = "AC-995-1: WHEN a visitor opens the list THEN it shows their items.";
  for (const code of [`    ${example}`, `\t${example}`, ["```md", example, "```"].join("\n"), `~~~md\n${example}\n~~~`]) {
    const result = run(`${code}\n\n${scope}`);
    assert.equal(result.status, 1, code);
    assert.match(result.stderr, /missing acceptance checks/i, code);
    assert.doesNotMatch(result.stderr, /missing out-of-scope/i, code);
  }
});

test("AC-995-3: WHEN scope contains only an HTML comment THEN readiness reports missing scope", () => {
  const run = readinessRunner();
  for (const scopeLine of [
    "## Out of scope\n\n<!-- Fill this in",
    "## Out of scope\n\n<!-- Fill this in\n- Editing items.",
    "Out of scope: <!-- Fill this in",
    "Out of scope: <!-- Fill this in -->",
  ]) {
    const result = run(`${checks}\n${scopeLine}`);
    assert.equal(result.status, 1, scopeLine);
    assert.match(result.stderr, /missing out-of-scope/i, scopeLine);
    assert.doesNotMatch(result.stderr, /missing acceptance checks/i, scopeLine);
  }
  assert.equal(run(`${checks}\nOut of scope: Editing items. <!-- Add more later`).status, 0);
  assert.equal(run(`${checks}\n\`\`\`md\n<!--\n\`\`\`\n${scope}`).status, 0);
});

test("AC-995-3: WHEN a list item wraps onto an indented line or a code span holds a comment marker THEN readiness keeps the checks", () => {
  const run = readinessRunner();
  const wrapped = "- AC-995-1: WHEN a visitor opens the list\n    THEN it shows items.\n";
  assert.equal(run(`${wrapped}\n${scope}`).status, 0);
  assert.equal(run(`The rule treats \`<!--\` as a marker.\n\n${checks}\n${scope}`).status, 0);
  assert.equal(run(`The rule treats \`\`<!--\`\` as a marker.\n\n${checks}\n${scope}`).status, 0);
});

test("AC-995-2: WHEN a reviewer judges a local-mode PR THEN the claim saved with the issue file is the build-start record", () => {
  const check = skill("pr-review").split(/^\d+\. \*\*/m).find((step) => step.startsWith("The fence:")) ?? "";
  assert.match(check, /In local mode, the claim saved in the issue file is the build-start record[^\n]*The file needs no history/);
  assert.doesNotMatch(check, /issue file's history/);
});

test("AC-995-3: WHEN a comment hides a continuation line or a code span has unequal backtick runs THEN readiness reads the real comment", () => {
  const run = readinessRunner();
  const hidden = run(`- AC-995-1: WHEN a visitor opens the list\n    <!-- THEN it shows items. -->\n\n${scope}`);
  assert.equal(hidden.status, 1);
  assert.match(hidden.stderr, /missing acceptance checks/i);
  const unequal = run(`\`<!-- \`\`\n${checks}\n${scope}\n-->`);
  assert.equal(unequal.status, 1);
  assert.match(unequal.stderr, /missing acceptance checks/i);
  assert.match(unequal.stderr, /missing out-of-scope/i);
  for (const empty of ["- [ ]", "- [x]", "[ ]"]) assert.equal(run(`${checks}\n## Out of scope\n\n${empty}\n`).status, 1, empty);
  assert.equal(run(`${checks}\n## Out of scope\n\n- [ ] Editing items.\n`).status, 0);
  assert.equal(run(`The rule treats \`a\n<!-- b\` as a marker.\n\n${checks}\n${scope}`).status, 0);
});

test("AC-995-2: WHEN a local claim changes the issue status THEN the coordinator and reviewer hash the body without Status and Comments", () => {
  const claim = coordinateText().split(/^\d+\. \*\*/m).find((step) => step.startsWith("Claim it.")) ?? "";
  const check = skill("pr-review").split(/^\d+\. \*\*/m).find((step) => step.startsWith("The fence:")) ?? "";
  assert.match(claim, /local file, hash the body with its `Status:` line and its `## Comments` section removed and trailing whitespace trimmed, because claiming edits both and can add a Comments section/);
  assert.match(check, /Hash the file body the way the coordinator did, without its `Status:` line and `## Comments` section and with trailing whitespace trimmed/);
});

test("AC-3 / AC-1793-7: readiness accepts installed Docs references and rejects unknown names", () => {
  const dir = tmp();
  for (const [field, expected] of [
    ["**Docs:** `web-security`, a11y", 0],
    ["Docs: web-security, invented", 1],
    ["Docs: ../web-security", 1],
  ]) {
    const body = `${checks}\n${scope}\n${field}\n`;
    const result = spawnSync(process.execPath, [script], { cwd: dir, env: safeEnv(), encoding: "utf8", input: body });
    assert.equal(result.status, expected, result.stderr);
    if (expected) assert.match(result.stderr, /Unknown Docs reference/);
  }
  assert.match(skill("issues"), /Docs line.*comma-separated/);
});
