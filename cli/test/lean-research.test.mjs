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

// research/SKILL.md on aimain before #2681, in UTF-8 bytes, the same in both mirrors.
const BEFORE_2681 = 13921;
const CAPTURE = "references/capture.md";
// The capture procedure moved out of step 9: no copy may stay inline in the entry.
const PROCEDURE = [
  "check that the repo is private and refuse a public one",
  "read its `research-library.json`, write the entry where it says, run its checks, and open a pull request. Don't ask.",
  "offer once to make a private one. Record the answer, so you never offer again.",
  "Done when the library's checks pass and the pull request is open, or the refusal or the \"no\" is recorded.",
];
// Each path through step 9: what it must still read in the entry, and whether it loads the capture reference.
const PATHS = [
  { path: "a quick lookup", keeps: /Skip it for a quick lookup \(a version, a doc link\)/, loads: false },
  { path: "private research", keeps: /In `private` mode the dossier is already in the library \(step 2\)\./, loads: false },
  { path: "Full automation", keeps: /\*\*On Full automation, skip this step:\*\* no offer, no capture, `offered` left unset\. Step 10's FYI says the dossier wasn't saved to a library\./, loads: false },
  { path: "a new repo-mode dossier below Full", keeps: /in `repo` mode below Full: follow `references\/capture\.md`\./, loads: true },
];

function stepNine(skill) {
  const step = section(skill, "How").split(/\n(?=\d+\. )/).find((text) => text.startsWith("9. "));
  assert.ok(step, "missing step 9");
  return step;
}

/** The `references/...` files a path through step 9 loads: none when the entry tells it to skip. */
function loads(step, path) {
  return path.loads ? [...step.matchAll(/`(references\/[^`]+)`/g)].map((m) => m[1]) : [];
}

test("AC-2681-1: WHEN step 9 is followed for a quick lookup, private research, Full and a new repo-mode dossier below Full THEN only the last loads the capture reference and every path keeps its required steps", () => {
  const dir = install();
  const entries = [];
  for (const root of ROOTS) {
    const entryPath = `${dir}/${root}/research/SKILL.md`;
    entries.push(readFileSync(entryPath));
    const skill = readFileSync(entryPath, "utf8").replaceAll("\r\n", "\n");
    const step = stepNine(skill);

    for (const path of PATHS) {
      assert.match(step, path.keeps, `${root} · ${path.path}: step 9 keeps its rule`);
      assert.deepEqual(loads(step, path), path.loads ? [CAPTURE] : [], `${root} · ${path.path}: the files it loads`);
    }
    assert.match(indexed(skill).get(CAPTURE) ?? "", /Step 9: a new dossier in `repo` mode below Full/, `${root}: the References row loads ${CAPTURE} for step 9 only`);
    for (const line of PROCEDURE) assert.ok(!skill.includes(line), `${root}: no inline copy of "${line}" in the entry`);

    // The reference resolves next to the entry and keeps the procedure, its privacy rule and the library sections it names.
    const capture = readFileSync(`${dir}/${root}/research/${CAPTURE}`, "utf8").replaceAll("\r\n", "\n");
    for (const line of PROCEDURE) assert.ok(capture.includes(line), `${root}: ${CAPTURE} keeps "${line}"`);
    assert.match(capture, /`~\/\.onrails\/profile\.toml`, never `docs\/profile\.toml`/);
    assert.match(capture, /its name and link stay out of the project, the board, issues and FYIs/);
    const library = readFileSync(`${dir}/${root}/research/references/library.md`, "utf8");
    const named = [...capture.matchAll(/"([^"]+)" in `library\.md`|`library\.md` says \("([^"]+)"\)/g)].map((m) => m[1] ?? m[2]);
    assert.deepEqual(named, ["Find the library", "Capture", "No library yet", "Privacy"], `${root}: the library sections ${CAPTURE} names`);
    for (const name of named) {
      assert.match(library, new RegExp(`^## ${name}$`, "m"), `${root}: ${CAPTURE} names library.md's "${name}" section, which exists`);
    }
  }
  assert.deepEqual(entries[0], entries[1], "both mirrors install the same entry file");
  assert.ok(entries[0].length < BEFORE_2681, `entry file shrank: ${entries[0].length} B < ${BEFORE_2681} B`);
});

test("AC-2681-1: reuse keeps its private handoff and the digest refresh in the entry, without the capture reference", () => {
  const dir = install();
  for (const root of ROOTS) {
    const skill = readFileSync(`${dir}/${root}/research/SKILL.md`, "utf8").replaceAll("\r\n", "\n");
    const how = section(skill, "How");
    assert.match(how, /Reuse each `current` dossier and finish that question here\. In `private` mode, its handoff follows step 10\./);
    assert.match(how, /\*\*In `private` mode, including on Full and when reusing a dossier,\*\* give the CTO the recommendation in plain words\./);
    assert.match(how, /11\. \*\*Refresh the app's digest\*\* once the decision is made/);
    assert.match(stepNine(skill), /Skip it for a quick lookup \(a version, a doc link\) and a reused dossier\./);
  }
});
