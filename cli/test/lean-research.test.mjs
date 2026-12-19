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

// research/SKILL.md on aimain before #2738 slice 1, in UTF-8 bytes, the same in both mirrors.
const BEFORE_2738 = 13394;
const DOSSIER = "references/dossier.md";
// Steps 3 to 8, each with the instructions a new dossier needs, in the reference only.
const DOSSIER_STEPS = [
  { n: 3, has: ["from the `idea` skill's `templates/research.md`", "Include at least three options, a label for every claim", "Report only what's new against the brief's KNOWN list"] },
  { n: 4, has: ["Record the exact model ID, effort, harness, dates and brief for every role (`provenance.md`)", "Use `unknown` when the session doesn't show it. Never guess."] },
  { n: 5, has: ["A fresh session, on another model if you have one, checks every claim and writes `fact-check.csv`", "Each finding gets fixed, disputed or accepted, with a reason. Until then the dossier is `draft`."] },
  { n: 6, has: ["the question, the decision it fed, the date, the status, the re-check date and the author's model and effort", "Use the manifest for a library row."] },
  { n: 7, has: ["`node .agents/skills/research/scripts/check-research.mjs docs/research/`", "Done when it passes."] },
  { n: 8, has: ["`Research-Model: <exact ID>` and `Research-Effort: <effort or unknown>`, in the commit and the pull request"] },
];
// Details only the walkthrough needs: none may stay in the default read.
const WALKTHROUGH = ["Include at least three options", "exact model ID, effort, harness", "fact-check.csv", "Research-Model:", "check-research.mjs", "the re-check date and the author's model"];

/** The numbered steps of a text, as { number: text }. */
function numbered(text) {
  return Object.fromEntries(text.split(/\n(?=\d+\. )/).filter((t) => /^\d+\. /.test(t)).map((t) => [Number.parseInt(t, 10), t]));
}

test("AC-12181916-1: WHEN a research gap has passed the lookup step and needs a new dossier THEN the installed skill points to the template, provenance fields, fact-check and indexing sequence of steps 3 to 8", () => {
  const dir = install();
  for (const root of ROOTS) {
    const skill = readFileSync(`${dir}/${root}/research/SKILL.md`, "utf8").replaceAll("\r\n", "\n");
    const how = section(skill, "How");
    // The pointer sits after step 2's receipt check and before step 3, so it is read before the dossier is written.
    const pointer = how.slice(how.indexOf("No receipt, no research"), how.indexOf("\n3. "));
    assert.ok(pointer.includes(`Load \`${DOSSIER}\` before step 3`), `${root}: the new-dossier path loads ${DOSSIER} before step 3`);
    assert.match(indexed(skill).get(DOSSIER) ?? "", /Steps 3 to 8: a new dossier after step 2's receipt check/, `${root}: the References row loads ${DOSSIER}`);

    assert.ok(exists(dir, `${root}/research/${DOSSIER}`), `${root}: ${DOSSIER} resolves next to the entry`);
    const ref = readFileSync(`${dir}/${root}/research/${DOSSIER}`, "utf8").replaceAll("\r\n", "\n");
    const steps = numbered(ref);
    assert.deepEqual(Object.keys(steps).map(Number), [3, 4, 5, 6, 7, 8], `${root}: ${DOSSIER} has steps 3 to 8, in order, none missing`);
    for (const { n, has } of DOSSIER_STEPS) {
      for (const text of has) assert.ok(steps[n].includes(text), `${root}: ${DOSSIER} step ${n} keeps "${text}"`);
      assert.ok(steps[n].startsWith(`${n}. **${numbered(skill)[n].match(/^\d+\. \*\*([^*.:]+)/)[1]}`), `${root}: step ${n} has the entry's title`);
    }
    // Every file the walkthrough names resolves in the installed kit.
    for (const [, name] of ref.matchAll(/`((?:desk-research|provenance)\.md)`/g)) assert.ok(exists(dir, `${root}/research/references/${name}`), `${root}: ${DOSSIER} names ${name}, which is installed`);
    assert.ok(exists(dir, `${root}/idea/templates/research.md`), `${root}: the dossier template is installed`);
    assert.ok(exists(dir, `${root}/research/scripts/check-research.mjs`), `${root}: the check script is installed`);
    assert.match(ref, /Then go back to `SKILL\.md` step 9\./);
  }
});

test("AC-12181916-2: WHEN a lookup is answered by a current dossier THEN the default read omits the walkthrough and keeps per-question lookup, destination, receipt enforcement and fact-check before use", () => {
  const dir = install();
  const entries = [];
  for (const root of ROOTS) {
    const entryPath = `${dir}/${root}/research/SKILL.md`;
    entries.push(readFileSync(entryPath));
    const skill = readFileSync(entryPath, "utf8").replaceAll("\r\n", "\n");
    const steps = numbered(section(skill, "How"));

    assert.match(steps[0], /^0\. \*\*Choose where it goes\.\*\* Run `node \.agents\/skills\/research\/scripts\/research-library\.mjs destination <project dir>`/, `${root}: destination selection`);
    assert.match(steps[1], /Run `node \.agents\/skills\/research\/scripts\/research-lookup\.mjs "<question>" --task <id> --role research` for each question/, `${root}: per-question lookup`);
    assert.match(steps[1], /Reuse each `current` dossier and finish that question here\./, `${root}: a hit ends at step 1`);
    assert.match(steps[2], /\*\*No receipt, no research \(#2068\)\.\*\* Before committing the brief, `node \.agents\/skills\/research\/scripts\/research-lookup\.mjs require --task <id>` must exit 0\./, `${root}: receipt enforcement`);
    assert.match(steps[5], /^5\. \*\*Fact-check before anyone acts on it\.\*\* A fresh session checks every claim\. Until then the dossier is `draft`\./, `${root}: fact-check before use`);

    for (const detail of WALKTHROUGH) {
      assert.ok(!skill.includes(detail), `${root}: the default read has no "${detail}"`);
      assert.ok(readFileSync(`${dir}/${root}/research/${DOSSIER}`, "utf8").includes(detail), `${root}: ${DOSSIER} keeps "${detail}"`);
    }
  }
  assert.deepEqual(entries[0], entries[1], "both mirrors install the same entry file");
  assert.ok(entries[0].length < BEFORE_2738, `entry file shrank: ${entries[0].length} B < ${BEFORE_2738} B`);
});

// research/SKILL.md on aimain before #2623, in UTF-8 bytes, the same in both mirrors.
const BEFORE_2623 = 12274;
const DISPATCH = "references/cto-dispatch.md";
// The setup and diagnosis instructions: only the reference holds them, never the entry.
const DISPATCH_DETAIL = [
  "`[research] planner = [\"<command>\", \"<args>\"...]`",
  "Without either, a run comments that it stopped and releases its label.",
  "only the report's `## Public recommendation` section, after the restricted-term, link and private-path checks",
  "only when its `Checked: <fact> @ <sha>` line names main's head",
  "The report itself goes to the library as `cto-<issue>-<revision>`.",
  "an edit to the question makes a new revision, and the next sweep answers it again. A failed run waits for an edit.",
  "a question waited 30 minutes with no run. Send one ℹ️ FYI through `ask` naming it, and keep sweeping.",
];
// What every reader of the entry keeps, whatever the task: the trigger and the one-launcher duty.
const DISPATCH_DUTY = [
  /`research` issues that carry a `Library checked:` line/,
  /`scripts\/research-dispatch\.mjs sweep --repo <owner>\/<repo>`/,
  /It is the only launcher: never start a run for such an issue another way, and never call its `run` yourself\./,
];

test("AC-2623-1: WHEN the installed research entry is inspected for a local topic lookup and for setting up or diagnosing CTO dispatch THEN only the latter path loads the full Unattended CTO questions instructions from a working reference", () => {
  const dir = install();
  const entries = [];
  for (const root of ROOTS) {
    const entryPath = `${dir}/${root}/research/SKILL.md`;
    entries.push(readFileSync(entryPath));
    const skill = readFileSync(entryPath, "utf8").replaceAll("\r\n", "\n");

    // A local topic lookup reads steps 0 to 2 and never meets the dispatch reference.
    const how = section(skill, "How");
    assert.ok(!how.includes(DISPATCH), `${root}: a local lookup never loads ${DISPATCH}`);
    assert.match(how, /research-lookup\.mjs "<question>" --task <id> --role research/, `${root}: the lookup path is intact`);

    // Setting up or diagnosing dispatch: the short trigger keeps its duties and points to the reference.
    const entry = section(skill, "Unattended CTO questions");
    for (const duty of DISPATCH_DUTY) assert.match(entry, duty, `${root}: the entry keeps ${duty}`);
    assert.ok(entry.includes(`\`${DISPATCH}\``), `${root}: setup or diagnosis loads ${DISPATCH}`);
    assert.match(entry, /ALARM #<n>/, `${root}: an alarm line sends the sweeper to the reference`);
    assert.match(indexed(skill).get(DISPATCH) ?? "", /Setting up or diagnosing CTO dispatch/, `${root}: the References row loads ${DISPATCH} for dispatch only`);
    for (const [path, when] of indexed(skill)) if (path !== DISPATCH) assert.doesNotMatch(when, /dispatch/i, `${root}: ${path} is not loaded for dispatch`);

    // One copy only: the full instructions live in the reference, which resolves next to the entry.
    for (const text of DISPATCH_DETAIL) assert.ok(!skill.includes(text), `${root}: no inline copy of "${text}" in the entry`);
    assert.ok(exists(dir, `${root}/research/${DISPATCH}`), `${root}: ${DISPATCH} resolves next to the entry`);
    const ref = readFileSync(`${dir}/${root}/research/${DISPATCH}`, "utf8").replaceAll("\r\n", "\n");
    for (const text of DISPATCH_DETAIL) assert.ok(ref.includes(text), `${root}: ${DISPATCH} keeps "${text}"`);
    for (const duty of DISPATCH_DUTY) assert.match(ref, duty, `${root}: ${DISPATCH} restates ${duty}`);
    assert.ok(exists(dir, `${root}/research/scripts/research-dispatch.mjs`), `${root}: the launcher it names is installed`);
    assert.ok(exists(dir, `${root}/ask/SKILL.md`), `${root}: the ask skill it sends alarms through is installed`);
  }
  assert.deepEqual(entries[0], entries[1], "both mirrors install the same entry file");
  assert.ok(entries[0].length < BEFORE_2623, `entry file shrank: ${entries[0].length} B < ${BEFORE_2623} B`);
});
