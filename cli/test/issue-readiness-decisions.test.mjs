// #1507: an issue's `## Decisions` section. The readiness check fails a decision that is open, has no source, cites a
// source that isn't docs, the library or a dossier, or names a docs or dossier file the checkout doesn't have.
import assert from "node:assert/strict";
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const script = join(root, ".agents/skills/issues/scripts/check-issue-readiness.mjs");
// #2318: a ready body names a caller that keeps working, and its `auto` check names the wrong build it catches.
const keeps = "**Keeps working:** the list page for a signed-in owner.\n";
const checks = "## Acceptance checks\n\n- [ ] `auto` AC-995-1: WHEN a visitor opens the list\n  THEN it shows their items.\n"
  + "  Proof — the list route test; catches: a build that shows another user's items.\n\n" + keeps;
const scope = `${keeps}\n## Out of scope\n\n- Editing items.\n`;
const MISSING_CHECKS = "Missing acceptance checks. Add AC-<issue>-<n>: WHEN <situation> THEN <result>.";
const MISSING_SCOPE = "Missing out-of-scope line. Write what this issue excludes.";
const MISSING_KEEPS = 'Missing keeps-working line: add "Keeps working: <one existing caller that must still work>".';

// A checkout with one decision record and one dossier, so `docs/` and `dossier:` sources can exist or not.
function checkout() {
  const dir = tmp("onrails-decisions-");
  mkdirSync(join(dir, "docs", "decisions"), { recursive: true });
  mkdirSync(join(dir, "docs", "research"), { recursive: true });
  writeFileSync(join(dir, "docs", "decisions", "12-1.md"), "# Store lists in D1\n");
  writeFileSync(join(dir, "docs", "research", "storage.md"), "# Storage\n");
  return dir;
}

// Runs the check on a body from stdin, in the checkout `cwd`, the way issue-readiness.test.mjs does.
function runner(cwd = checkout()) {
  const dir = tmp();
  const inputFile = join(dir, "stdin");
  const errorFile = join(dir, "stderr");
  return (body) => {
    writeFileSync(inputFile, body);
    const stdin = openSync(inputFile, "r");
    const stderr = openSync(errorFile, "w");
    try {
      const result = spawnSync(process.execPath, [script], { cwd, stdio: [stdin, "ignore", stderr], env: safeEnv({}, { cwd }), timeout: 5000 });
      assert.ifError(result.error);
      return { status: result.status, stderr: readFileSync(errorFile, "utf8") };
    } finally {
      closeSync(stdin);
      closeSync(stderr);
    }
  };
}

const issue = (...lines) => `${checks}\n${scope}\n## Decisions\n\n${lines.join("\n")}\n`;

test("AC-1507-1: WHEN every decision cites docs, the library or a dossier THEN the readiness check passes", () => {
  const run = runner();
  const passing = [
    issue(
      "- Store lists in D1 · source: docs/decisions/12-1.md",
      "* Use the playbook's retry rule · source: library:playbooks/retries.md",
      "1. Keep files on R2 · Source: `dossier:docs/research/storage.md`",
      "+ Sort by newest · source: `docs/decisions/12-1.md`",
      "The section's prose is not a decision.",
    ),
    issue(),
    `${checks}\n${scope}\n### Decisions ###\n\n- Store lists in D1 · source: docs/decisions/12-1.md\n`,
  ];
  for (const body of passing) assert.deepEqual(run(body), { status: 0, stderr: "" }, body);
});

test("AC-1507-2: WHEN an issue names an open decision THEN the check fails and names it", () => {
  const run = runner();
  const result = run(issue("- Store lists in D1 · source: docs/decisions/12-1.md", "- Pick the file store · open", "- Pick a queue · OPEN"));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /^Open decision: "Pick the file store"\. .*cite its source/m);
  assert.match(result.stderr, /^Open decision: "Pick a queue"\./m);
  assert.doesNotMatch(result.stderr, /Store lists in D1/);
  assert.equal(result.stderr.trim().split("\n").length, 2);
});

test("AC-1507-2: WHEN an open decision sits beside missing scope THEN both are named, the old message first", () => {
  const run = runner();
  const result = run(`${checks}\n## Decisions\n\n- Pick the file store · open\n`);
  assert.equal(result.status, 1);
  const lines = result.stderr.trim().split("\n");
  assert.equal(lines[0], MISSING_SCOPE);
  assert.match(lines[1], /^Open decision: "Pick the file store"/);
});

test("AC-1507-3: WHEN a decision has no source THEN the check fails and names the decision", () => {
  const run = runner();
  for (const line of ["- Pick the file store", "- Pick the file store · because it's cheap", "- Pick the file store · source:", "- Pick the file store · source: ``"]) {
    const result = run(issue(line));
    assert.equal(result.status, 1, line);
    assert.match(result.stderr, /^Decision without a source: "Pick the file store"\./m, line);
  }
});

test("AC-1507-3: WHEN a source is not docs, the library or a dossier THEN the check fails and names the decision and source", () => {
  const run = runner();
  const unknown = [
    "https://example.com/storage", "notes/storage.md", "docs/../docs/decisions/12-1.md", "/docs/decisions/12-1.md",
    "docs\\decisions\\12-1.md", "docs/", "library:", "dossier:notes/storage.md", "dossier:docs/research/storage.txt",
    "dossier:docs/research/../decisions/12-1.md", "the team call",
  ];
  for (const source of unknown) {
    const result = run(issue(`- Keep files on R2 · source: ${source}`));
    assert.equal(result.status, 1, source);
    assert.match(result.stderr, /^Unknown decision source: "Keep files on R2" cites ".*"\. Cite docs\/<path>, library:<path> or dossier:docs\/research\/<file>\.md\.$/m, source);
    assert.ok(result.stderr.includes(`cites "${source}"`), source);
  }
});

test("AC-1507-7: WHEN a docs or dossier source names a missing file THEN the check fails and names the path", () => {
  const run = runner();
  const cases = [
    ["docs/decisions/99-1.md", "docs/decisions/99-1.md"],
    ["dossier:docs/research/queues.md", "docs/research/queues.md"],
    ["docs/decisions", "docs/decisions"],
    ["docs/decisions/12-1.md/more.md", "docs/decisions/12-1.md/more.md"],
  ];
  for (const [source, path] of cases) {
    const result = run(issue(`- Pick a queue · source: ${source}`));
    assert.equal(result.status, 1, source);
    assert.match(result.stderr, /^Decision source not found: "Pick a queue" cites /m, source);
    assert.ok(result.stderr.includes(`cites ${path}, `), source);
  }
  // The check reads the checkout it runs from, not the kit's.
  const empty = runner(tmp("onrails-empty-"));
  assert.match(empty(issue("- Store lists in D1 · source: docs/decisions/12-1.md")).stderr, /not found: "Store lists in D1"/);
});

test("AC-1507-8: WHEN an issue has no Decisions section THEN the result is the same as before", () => {
  const run = runner();
  const cases = [
    [checks + "\n" + scope, 0, ""],
    [scope, 1, `${MISSING_CHECKS}\n`],
    [checks, 1, `${MISSING_SCOPE}\n`],
    ["", 1, `${MISSING_CHECKS}\n${MISSING_SCOPE}\n${MISSING_KEEPS}\n`],
    [`${checks}\n${scope}\n## Decision log\n\n- Pick the file store · open\n`, 0, ""],
    [`${checks}\n${scope}\nWe left one decision open: - Pick the file store · open\n`, 0, ""],
  ];
  for (const [body, status, stderr] of cases) assert.deepEqual(run(body), { status, stderr }, body);
});

test("AC-1507-8: WHEN a Decisions section sits in a code block, a quote or a comment THEN the check ignores it", () => {
  const run = runner();
  const hidden = [
    "```md\n## Decisions\n\n- Pick the file store · open\n```\n",
    "> ## Decisions\n>\n> - Pick the file store · open\n",
    "<!--\n## Decisions\n\n- Pick the file store · open\n-->\n",
    "## Decisions\n\n```md\n- Pick the file store · open\n```\n> - Pick a queue · open\n<!-- - Pick a cache · open -->\n",
  ];
  for (const block of hidden) assert.deepEqual(run(`${checks}\n${scope}\n${block}`), { status: 0, stderr: "" }, block);
});

test("AC-1507-6: WHEN the skills are synced THEN the copies of the changed files match their masters", () => {
  const result = spawnSync(process.execPath, ["scripts/sync-skills.mjs", "--check"], { cwd: root, encoding: "utf8", env: safeEnv() });
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
  const masters = ["issues/scripts/check-issue-readiness.mjs", "issues/references/consistency.md", "issues/templates/slice.md", "research/SKILL.md"];
  for (const file of masters) {
    const master = readFileSync(join(root, ".agents/skills", file), "utf8");
    assert.equal(readFileSync(join(root, ".claude/skills", file), "utf8"), master, file);
  }
  const template = readFileSync(join(root, ".agents/skills/issues/templates/slice.md"), "utf8");
  assert.equal(readFileSync(join(root, ".github/ISSUE_TEMPLATE/slice.md"), "utf8"), template);
  assert.match(template, /^## Decisions\n/m);
  assert.match(template, /^- .+ · source: docs\/decisions\/<issue>-<n>\.md$/m);
});
