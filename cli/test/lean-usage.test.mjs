// #2479: scripts/lean/usage.mjs counts skill and rule usage from local logs, and its report holds only names and counts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { END, RULES, START, countLogs, withSection } from "../../scripts/lean/usage.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/usage.mjs", import.meta.url));
const FIXTURES = fileURLToPath(new URL("fixtures/lean-usage", import.meta.url));
const LOGS = ["claude.jsonl", "codex.jsonl", "loop.log"].map((n) => join(FIXTURES, n));
const NAMES = ["back", "build", "pr-review", "qa"];

/** A skills folder holding only `NAMES`, so the counts don't move when the kit adds a skill. */
function skillsDir() {
  const dir = tmp("onrails-lean-skills-");
  for (const n of NAMES) mkdirSync(join(dir, n));
  return dir;
}

const run = (args) => spawnSync(process.execPath, [SCRIPT, "--skills", skillsDir(), ...args], { encoding: "utf8" });

test("fixture logs give the exact expected counts", () => {
  const counts = countLogs(LOGS, NAMES);
  assert.equal(counts.files, 3);
  assert.equal(counts.lines, 23);
  assert.deepEqual(counts.skills, {
    back: { invocations: 1, loads: 0 },
    build: { invocations: 1, loads: 2 },
    "pr-review": { invocations: 0, loads: 1 },
    qa: { invocations: 0, loads: 1 },
    "(other)": { invocations: 1, loads: 0 },
  });
  assert.deepEqual(counts.rules, {
    "pr-body-cites-decision": { held: 1, broke: 1, unknown: 1 },
    "review-verdict-present": { held: 1, broke: 1, unknown: 0 },
    "issue-read-via-trust": { held: 1, broke: 2, unknown: 0 },
    "background-via-registry": { held: 1, broke: 2, unknown: 0 },
  });
});

test("a folder is read whole, the same as its files", () => {
  assert.deepEqual(countLogs([FIXTURES], NAMES), countLogs(LOGS, NAMES));
});

test("the report holds only skill names, rule names and counts, never a log line or path", () => {
  const res = run(["--stdout", ...LOGS]);
  assert.equal(res.status, 0, res.stderr);
  const out = res.stdout;
  for (const log of LOGS) {
    for (const line of readFileSync(log, "utf8").split("\n").filter(Boolean)) assert.ok(!out.includes(line), "a log line leaked");
  }
  for (const text of ["sekret-user", "acme", "secret-app", "made-up-skill", "1669", "/tmp", "npm run dev", "looks fine", FIXTURES, "lean-usage"]) {
    assert.ok(!out.includes(text), `"${text}" leaked`);
  }
  const allowed = new Set([...NAMES, "(other)", ...RULES]);
  const rows = out.split("\n").filter((l) => /^\| /.test(l) && !/^\| (?:Skill|Rule) \|/.test(l));
  assert.equal(rows.length, NAMES.length + 1 + RULES.length);
  for (const row of rows) {
    const [name, ...cells] = row.split("|").slice(1, -1).map((c) => c.trim());
    assert.ok(allowed.has(name), `unexpected row name ${name}`);
    for (const c of cells) assert.match(c, /^\d+$/);
  }
});

test("the report replaces its own section in docs/lean-core.md and keeps the rest", () => {
  const dir = tmp("onrails-lean-out-");
  const out = join(dir, "lean-core.md");
  writeFileSync(out, `# Lean core\n\nIntro.\n\n## Usage from real logs\n\n${START}\nold\n${END}\n\n## Later\n\nKept.\n`);
  const res = run(["--out", out, ...LOGS]);
  assert.equal(res.status, 0, res.stderr);
  const doc = readFileSync(out, "utf8");
  assert.ok(doc.startsWith("# Lean core\n\nIntro.\n"));
  assert.ok(doc.endsWith("## Later\n\nKept.\n"));
  assert.ok(!doc.includes("\nold\n"));
  assert.equal(doc.split(START).length, 2);
  assert.match(doc, /\| build \| 1 \| 2 \|/);
});

test("a new file gets a heading and the section", () => {
  const doc = withSection("", `${START}\nx\n${END}`);
  assert.equal(doc, `# Lean core\n\n## Usage from real logs\n\n${START}\nx\n${END}\n`);
});

test("a missing log path fails without echoing the path", () => {
  const res = run(["--stdout", "/nowhere/secret-app/log.jsonl"]);
  assert.equal(res.status, 2);
  assert.ok(!res.stderr.includes("secret-app"));
});
