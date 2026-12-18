import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

// The checked-in plugin CLI carries the bundled core kit, so this installs what a person gets.
const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const ROOTS = [".agents/skills", ".claude/skills"];
const SCAN = "references/competitor-scan.md";
// research/SKILL.md on aimain before #2577, in UTF-8 bytes, the same in both mirrors.
const BEFORE_BYTES = 14841;
// The market comparison checklist: one phrase per step that only the scan needs.
const CHECKLIST = [
  "**Find 3 to 8 competitors,**",
  "its pricing and free tier",
  "**What users complain about:**",
  "**The gaps:**",
  "**Write it** from the template",
  "**Fact-check it in the background,**",
  "**Bring back five lines**",
];
// What each kind of research reads in the entry file before it loads anything else.
const CASES = [
  { task: "a technical lookup", section: "How", loadsScan: false },
  { task: "a competitor scan", section: "Competitor scan", loadsScan: true },
];

function section(skill, heading) {
  const part = skill.split(/^## /m).find((text) => text.startsWith(`${heading}\n`));
  assert.ok(part, `missing ## ${heading}`);
  return part;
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

test("AC-2577-1: WHEN a technical lookup and a competitor scan use research THEN only the scan loads the market comparison checklist through its existing entry point", () => {
  const dir = install();
  const entries = [];
  for (const root of ROOTS) {
    const entryPath = `${dir}/${root}/research/SKILL.md`;
    const skill = readFileSync(entryPath, "utf8").replaceAll("\r\n", "\n");
    entries.push(readFileSync(entryPath));

    const rows = indexed(skill);
    for (const path of rows.keys()) assert.ok(exists(dir, `${root}/research/${path}`), `${root}/research indexes ${path}, which is installed`);
    assert.match(rows.get(SCAN) ?? "", /competitor scan/i, `${root}: the References row loads ${SCAN} for a competitor scan`);
    for (const [path, when] of rows) if (path !== SCAN) assert.doesNotMatch(when, /competitor/i, `${root}: ${path} is not loaded for a scan`);

    for (const { task, section: heading, loadsScan } of CASES) {
      assert.equal(section(skill, heading).includes(SCAN), loadsScan, `${root}: ${task} ${loadsScan ? "loads" : "never loads"} ${SCAN}`);
    }

    for (const phrase of CHECKLIST) assert.ok(!skill.includes(phrase), `${root}: no eager copy of "${phrase}" left in the entry file`);
    const scan = readFileSync(`${dir}/${root}/research/${SCAN}`, "utf8");
    for (const phrase of CHECKLIST) assert.ok(scan.includes(phrase), `${root}: ${SCAN} keeps "${phrase}"`);
  }
  assert.deepEqual(entries[0], entries[1], "both mirrors install the same entry file");
  assert.ok(entries[0].length < BEFORE_BYTES, `entry file shrank: ${entries[0].length} B < ${BEFORE_BYTES} B`);
});

test("AC-2577-1: the scan keeps its library lookup, draft state and independent fact-check, and callers still reach it", () => {
  const dir = install();
  for (const root of ROOTS) {
    const skill = readFileSync(`${dir}/${root}/research/SKILL.md`, "utf8").replaceAll("\r\n", "\n");
    const entry = section(skill, "Competitor scan");
    assert.match(entry, /^Competitor scan\n\nA lighter kind of research, started by the grill \(`\.\.\/idea\/references\/grill\.md`\)/);
    assert.match(entry, /^0\. \*\*Use step 0 above\.\*\*/m, `${root}: the destination and library step stays in the entry`);
    assert.match(entry, /stays `draft` until its independent fact-check is done/);

    const scan = readFileSync(`${dir}/${root}/research/${SCAN}`, "utf8");
    assert.match(scan, /Fact-check it in the background,\*\* the same way as `SKILL\.md` step 5\. Until then it's `draft`\./);
    assert.match(scan, /Say it's a draft until the fact-check is done\. In `private` mode use step 10's handoff in `SKILL\.md` instead\./);
    assert.match(scan, /Rerun `research-path\.mjs` at write time/);
    assert.match(scan, /The fact-checker reruns `research-path\.mjs` before writing\./);
    for (const sentence of scan.split(/(?<=\.)(?:\*\*)?\s+/).filter((text) => text.includes("docs/research/"))) {
      assert.match(sentence, /^In `repo` mode\b| in `repo` mode\.$/, sentence);
    }

    assert.match(readFileSync(`${dir}/${root}/idea/references/grill.md`, "utf8"), /the competitor scan \(see `research`, "Competitor scan"\)/);
    assert.match(readFileSync(`${dir}/${root}/join/SKILL.md`, "utf8"), /run the `research` skill's "Competitor scan"/);
  }
});
