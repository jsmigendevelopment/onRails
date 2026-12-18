import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

// The checked-in plugin CLI carries the bundled core kit, so this installs what a person gets.
const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const ROOTS = [".agents/skills", ".claude/skills"];
const REF = "references/auto-grill.md";
// routing/SKILL.md on aimain before #2622, in UTF-8 bytes, the same in both mirrors.
const BEFORE_BYTES = 12386;
// The full Auto grill instructions: one phrase per part that only choosing an auto grill run needs.
const INSTRUCTIONS = [
  "Recommend a run from this table when the person picks auto grill.",
  "| **Fine for most people** | Opus 5.5 at high or extra-high effort | GPT-6.2 Sol at high or extra-high effort |",
  "| **Best result** | Fable 5.2 at high effort | GPT-6.2 Astra at extra-high effort |",
  "write the model and effort used to the grill log's provenance",
];
// The Jobs row each kind of routing reads in the entry file before it loads anything else.
const CASES = [
  { task: "a builder assignment", row: /^\| Building an issue \|/m, loadsRef: false },
  { task: "choosing an auto grill run", row: /^\| \*\*Auto grill:\*\*/m, loadsRef: true },
];

function section(skill, heading) {
  const part = skill.split(/^## /m).find((text) => text.startsWith(`${heading}\n`));
  assert.ok(part, `missing ## ${heading}`);
  return part;
}

function row(table, pattern) {
  const line = table.split("\n").find((text) => pattern.test(text));
  assert.ok(line, `missing Jobs row ${pattern}`);
  return line;
}

/** The References table: `references/...` path → its "Load when" text. */
function indexed(skill) {
  const rows = section(skill, "References").matchAll(/^\| `(references\/[^`]+)` \| (.+) \|$/gm);
  return new Map([...rows].map((m) => [m[1], m[2]]));
}

function install() {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  return dir;
}

test("AC-2622-1: WHEN the installed routing entry is inspected for a builder assignment and for choosing an auto grill run THEN only the latter path loads the full Auto grill instructions from a working reference", () => {
  const dir = install();
  const entries = [];
  for (const root of ROOTS) {
    const entryPath = `${dir}/${root}/routing/SKILL.md`;
    const skill = readFileSync(entryPath, "utf8").replaceAll("\r\n", "\n");
    entries.push(readFileSync(entryPath));

    const rows = indexed(skill);
    for (const path of rows.keys()) assert.ok(exists(dir, `${root}/routing/${path}`), `${root}/routing indexes ${path}, which is installed`);
    assert.match(rows.get(REF) ?? "", /auto grill/i, `${root}: the References row loads ${REF} for an auto grill run`);
    for (const [path, when] of rows) if (path !== REF) assert.doesNotMatch(when, /auto grill/i, `${root}: ${path} is not loaded for auto grill`);

    const jobs = section(skill, "Jobs");
    for (const { task, row: pattern, loadsRef } of CASES) {
      assert.equal(row(jobs, pattern).includes(REF), loadsRef, `${root}: ${task} ${loadsRef ? "loads" : "never loads"} ${REF}`);
    }
    assert.ok(!/^## Auto grill$/m.test(skill), `${root}: no second inline Auto grill section`);

    for (const phrase of INSTRUCTIONS) assert.ok(!skill.includes(phrase), `${root}: no eager copy of "${phrase}" left in the entry file`);
    const ref = readFileSync(`${dir}/${root}/routing/${REF}`, "utf8");
    for (const phrase of INSTRUCTIONS) assert.ok(ref.includes(phrase), `${root}: ${REF} keeps "${phrase}"`);
  }
  assert.deepEqual(entries[0], entries[1], "both mirrors install the same entry file");
  assert.ok(entries[0].length < BEFORE_BYTES, `entry file shrank: ${entries[0].length} B < ${BEFORE_BYTES} B`);
});

test("AC-2622-1: the entry keeps the effort row, consent rules and provenance on fallback, and grill still reaches the table", () => {
  const dir = install();
  for (const root of ROOTS) {
    const skill = readFileSync(`${dir}/${root}/routing/SKILL.md`, "utf8").replaceAll("\r\n", "\n");
    assert.match(row(section(skill, "Jobs"), /^\| \*\*Auto grill:\*\*/m), /\*\*Strongest · high, or Everyday · high or extra-high\.\*\*[^\n]*On Full, don't ask: use the current model\./);
    const rules = section(skill, "Rules");
    assert.match(rules, /\*\*Below Full, ask before using the strongest tier, once per session\.\*\*/);
    // #2554 moved the rule's detail, the can't-switch provenance line included, to ask's "Strongest tier"; routing links it.
    assert.match(rules, /\[Strongest tier\]\(\.\.\/ask\/references\/agent-rules\.md#strongest-tier\)/);
    const strongest = readFileSync(`${dir}/${root}/ask/references/agent-rules.md`, "utf8").replaceAll("\r\n", "\n").split(/^## Strongest tier$/m)[1].split(/^## /m)[0];
    assert.match(strongest, /record the model and effort used in the plan's provenance \(`docs\/decisions\.md`, or the grill log\)/);

    const ref = readFileSync(`${dir}/${root}/routing/${REF}`, "utf8");
    assert.match(ref, /Below Full, ask before the strongest tier, as the rules say\. On Full, use the current model and don't ask\./);

    assert.match(readFileSync(`${dir}/${root}/idea/references/grill-auto.md`, "utf8"), /from `routing`'s `references\/auto-grill\.md`\./);
  }
});
