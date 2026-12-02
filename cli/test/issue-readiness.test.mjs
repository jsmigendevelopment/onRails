import assert from "node:assert/strict";
import { closeSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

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

test("AC-995-1: WHEN the Full update plan returns pr THEN readiness and a claim precede the update builder", () => {
  const loop = skill("coordinate").split("\n## The loop\n")[1] ?? "";
  const step = loop.split(/^2\. \*\*/m)[0];
  const action = step.match(/`pr`:([\s\S]*?)`wait`:/)?.[1] ?? "";

  assert.match(action, /Run step 3, including `check-issue-readiness\.mjs`/);
  assert.match(action, /Start the update builder only after the readiness check passes and the claim is recorded/);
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

test("AC-995-2: WHEN an issue body or claim changes after build start THEN review flags the edit and uses the original revision", () => {
  const claim = skill("coordinate").split(/^\d+\. \*\*/m).find((step) => step.startsWith("Claim it.")) ?? "";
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
  const claim = skill("coordinate").split(/^\d+\. \*\*/m).find((step) => step.startsWith("Claim it.")) ?? "";
  const check = skill("pr-review").split(/^\d+\. \*\*/m).find((step) => step.startsWith("The fence:")) ?? "";
  assert.match(claim, /local file, hash the body with its `Status:` line and its `## Comments` section removed and trailing whitespace trimmed, because claiming edits both and can add a Comments section/);
  assert.match(check, /Hash the file body the way the coordinator did, without its `Status:` line and `## Comments` section and with trailing whitespace trimmed/);
});

const edgeFields = [
  "- **Caller behaviour:** Opening a list shows the caller's items.",
  "- **Boundary:** The list can contain zero items.",
  "- **Reproduction:** Run the list tests with an empty list fixture.",
];
const negativeCheck = "- [ ] `auto` AC-1201-1: WHEN the list is empty THEN it must not show a loading spinner.\n";
const edgeIssue = (fields, acs) => `${fields.join("\n")}\n\n${checks}${acs}\n${scope}`;

test("AC-1201-1: WHEN an issue lacks a negative WHEN/THEN check THEN strict readiness exits 1 and names it", () => {
  const run = readinessRunner();
  for (const acs of [
    "",
    "- AC-1201-1: WHEN the list does not have items THEN it shows an empty state.\n",
    "- AC-1201-1: WHEN the list is empty THEN it shows the label `No items`.\n",
    `<!--\n${negativeCheck}-->\n`,
  ]) {
    const result = run(edgeIssue(edgeFields, acs), ["--strict"]);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /^Missing negative WHEN\/THEN check\./m);
  }
});

test("AC-1201-1: WHEN a field follows a wrapped check THEN strict readiness ends the check at the field", () => {
  const run = readinessRunner();
  for (const label of ["Reproduction", "Callers rely on", "Boundary", "**Skills**", "<!-- setup\n-->Reproduction"]) {
    const fields = label.endsWith("Reproduction") ? edgeFields.slice(0, 2) : edgeFields;
    const acs = `- AC-1201-1: WHEN the list is empty\n  THEN it shows the empty state.\n${label}: Run tests with no items.\n`;
    const body = edgeIssue(fields, acs);
    assert.deepEqual(run(body, ["--strict"]), {
      status: 1, stderr: "Missing negative WHEN/THEN check. Say what must not happen in the THEN result.\n",
    }, label);
    assert.deepEqual(run(body), { status: 0, stderr: "Warning: Missing negative WHEN/THEN check.\n" }, label);
    const wrappedNegative = body.replace("THEN it shows the empty state.", "THEN it shows the empty state and\n  never shows a loading spinner.");
    assert.deepEqual(run(wrappedNegative, ["--strict"]), { status: 0, stderr: "" }, label);
  }
});

test("AC-1201-1: WHEN a THEN result quotes a negation THEN strict readiness requires a negative check", () => {
  const run = readinessRunner();
  for (const result of [
    "the status is 'Not started'.",
    "the caller's status is ‘Not started’.",
    'the status is "Not started".',
    'the status is “Not started”.',
    "the status is ``No `items``.",
  ]) {
    const body = edgeIssue(edgeFields, `- AC-1201-1: WHEN the list is empty THEN ${result}\n`);
    const checked = run(body, ["--strict"]);
    assert.equal(checked.status, 1, result);
    assert.match(checked.stderr, /^Missing negative WHEN\/THEN check\./m, result);
  }
});

test("AC-1201-3: WHEN a THEN result contains unquoted negation THEN strict readiness passes", () => {
  const run = readinessRunner();
  for (const result of [
    "the list renders without a loading spinner.",
    "none of the items render.",
    "nothing is written.",
    "the list doesn't show a spinner.",
    "the list isn’t loading.",
    "the list can't show a spinner, and the status is 'Ready'.",
    "the user's list never shows 'Loading'.",
  ]) {
    const body = edgeIssue(edgeFields, `- AC-1201-3: WHEN the list is empty THEN ${result}\n`);
    assert.deepEqual(run(body, ["--strict"]), { status: 0, stderr: "" }, result);
  }
});

test("AC-1201-2: WHEN an issue lacks the reproduction line THEN strict readiness exits 1 and names it", () => {
  const run = readinessRunner();
  const [caller, boundary, reproduction] = edgeFields;
  for (const line of ["", "- **Reproduction:** <!-- Fill this in. -->", `> ${reproduction}`, `\`\`\`md\n${reproduction}\n\`\`\``]) {
    const result = run(edgeIssue([caller, boundary, line], negativeCheck), ["--strict", "-"]);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /^Missing reproduction line\./m);
    assert.doesNotMatch(result.stderr, /Missing negative WHEN\/THEN check/);
  }
});

test("AC-1201-2: WHEN a fenced example is nested in a list THEN its fields do not count", () => {
  const run = readinessRunner();
  const [caller, boundary, reproduction] = edgeFields;
  for (const example of [
    "- Example:\n    ```md\n    Reproduction: reproduces anywhere\n    ```",
    "- Example:\n      ~~~md\n      Reproduction: reproduces anywhere\n      <!-- ignored inside the fence\n      ~~~",
    "  - ```md\n    Reproduction: reproduces anywhere\n    ```",
    "<!--\n    ```md\n-->\n- Example:\n    ```md\n    Reproduction: reproduces anywhere\n    ```",
    "```md\n    ```\nReproduction: reproduces anywhere\n```",
  ]) {
    const body = edgeIssue([caller, boundary], negativeCheck) + example + "\n";
    assert.deepEqual(run(body, ["--strict"]), {
      status: 1, stderr: "Missing reproduction line. Name the runner, tools, data or access needed, or say 'reproduces anywhere'.\n",
    }, example);
    assert.deepEqual(run(body), { status: 0, stderr: "Warning: Missing reproduction line.\n" }, example);
    assert.deepEqual(run(body + reproduction + "\n", ["--strict"]), { status: 0, stderr: "" }, example);
  }
});

test("AC-1201-3: WHEN an issue has all four fields THEN readiness passes with or without strict mode", () => {
  const run = readinessRunner();
  const path = join(tmp(), "issue body.md");
  for (const body of [
    edgeIssue(edgeFields, negativeCheck),
    edgeIssue([
      "Caller behavior: Opening a list shows the caller's items.",
      "Boundary: The list can contain zero items.",
      "Reproduction: reproduces anywhere",
    ], "- AC-1201-3: WHEN the list is empty\n  THEN no loading spinner appears.\n").replaceAll("\n", "\r\n"),
  ]) {
    writeFileSync(path, body);
    assert.deepEqual(run("", [path]), { status: 0, stderr: "" });
    assert.deepEqual(run("", ["--strict", path]), { status: 0, stderr: "" });
  }
  const [caller, boundary, reproduction] = edgeFields;
  for (const [fields, message] of [
    [[boundary, reproduction], /^Missing caller behaviour\./m],
    [[caller, reproduction], /^Missing boundary\./m],
  ]) {
    const result = run(edgeIssue(fields, negativeCheck), ["--strict"]);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, message);
  }
});

test("AC-1201-4: WHEN the issues skill is read THEN it lists the four fields and gives one example", () => {
  const issues = skill("issues");
  const example = issues.split("**Example issue fields**")[1]?.split(/^6\. /m)[0] ?? "";
  const instructions = issues.split("**Example issue fields**")[0];
  for (const field of ["Caller behaviour:", "Boundary:", "Reproduction:"]) {
    assert.ok(instructions.includes(`\`${field}\``), `Missing instruction for ${field}`);
    assert.ok(example.includes(field), `Missing example for ${field}`);
  }
  assert.match(instructions, /negative WHEN\/THEN check/);
  assert.match(instructions, /check-issue-readiness\.mjs --strict <body-file>/);
  assert.match(example, /AC-\d+-\d+: WHEN .+ THEN .+ must not .+/);
});

test("AC-1201-5: WHEN an older issue lacks the new fields THEN default readiness warns once and preserves its exit status", () => {
  const run = readinessRunner();
  const ready = run(`${checks}\n${scope}`);
  assert.equal(ready.status, 0, ready.stderr);
  const lines = ready.stderr.trim().split("\n");
  assert.equal(lines.length, 1, ready.stderr);
  assert.match(lines[0], /^Warning: .*caller behaviour.*boundary.*negative WHEN\/THEN check.*reproduction/i);

  const unready = run(scope);
  assert.equal(unready.status, 1, unready.stderr);
  assert.equal(unready.stderr, `Missing acceptance checks. Add AC-<issue>-<n>: WHEN <situation> THEN <result>.\n${ready.stderr}`);
});
