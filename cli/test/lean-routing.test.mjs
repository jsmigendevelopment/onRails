import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { coordinateText } from "./coordinate-text.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

// The checked-in plugin CLI carries the bundled core kit, so this installs what a person gets.
const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const ROOTS = [".agents/skills", ".claude/skills"];
const REF = "references/escalation.md";
// routing/SKILL.md on aimain before #2677, in UTF-8 bytes, the same in both mirrors.
const BEFORE_BYTES = 11694;
// The detailed escalation procedure: one phrase per step that only an escalation decision needs.
const PROCEDURE = [
  "The builder goes Sonnet to Opus, then effort up: Sonnet · medium, Opus · medium, Opus · high.",
  "**Infrastructure errors and process blocks don't count against the model:**",
  "**Still failing after two steps?** Stop climbing.",
  "`coordinate`'s review cap follows this: with a step left, the extra round takes that step, never the next tier; with none left, go straight to the split (#406).",
  "**The profile's pick is step one.**",
];
// What a first assignment at the default tier reads in the entry file, and must keep reading.
const FIRST_ASSIGNMENT = [
  ["Tiers", /^\| \*\*Strongest\*\* \|/m],
  ["Tiers", /^\| \*\*Fast\*\* \| building most issues \|/m],
  ["Roles", /^\| \*\*Builder\*\* \| Sonnet 5\.5 \(Fast\) · medium \|/m],
  ["Escalation", /\*\*Start on the role's default\.\*\* Escalate only after a verified failure: a failed check or a rejected review, not a hunch\./],
  ["Escalation", /never to the strongest tier on its own/],
  ["Jobs", /^\| Building an issue \| Fast · \*\*medium\*\*\./m],
  ["Rules", /\*\*Below Full, ask before using the strongest tier, once per session\.\*\*/],
  ["Rules", /\*\*Never stop or restart a strongest-tier run without the person's yes\.\*\*/],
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

/** Relative markdown link targets (no fragment) outside code, plus backticked `references/...` paths. */
function targets(text) {
  const prose = text.replace(/^```[\s\S]*?^```/gm, "");
  const links = [...prose.replace(/`[^`\n]*`/g, "").matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1].split("#")[0])
    .filter((target) => target && !/^[a-z][a-z0-9+.-]*:/i.test(target));
  return [...links, ...[...prose.matchAll(/`(references\/[^`\s]+\.md)`/g)].map((m) => m[1])];
}

function install() {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  return dir;
}

test("AC-2677-1: WHEN the installed routing instructions are followed for a first assignment at the default tier and for an escalation decision THEN only the latter path loads the full reference and both paths retain their required steps", () => {
  const dir = install();
  const entries = [];
  for (const root of ROOTS) {
    const entryPath = `${dir}/${root}/routing/SKILL.md`;
    const skill = readFileSync(entryPath, "utf8").replaceAll("\r\n", "\n");
    entries.push(readFileSync(entryPath));

    const rows = indexed(skill);
    assert.match(rows.get(REF) ?? "", /escalate a job after a verified failure/, `${root}: the References row loads ${REF} for an escalation decision`);
    for (const [path, when] of rows) if (path !== REF) assert.doesNotMatch(when, /escalat/i, `${root}: ${path} is not loaded to escalate`);

    const trigger = section(skill, "Escalation");
    assert.match(trigger, /\*\*Deciding whether to escalate\?\*\* Load `references\/escalation\.md` first/, `${root}: the escalation path loads ${REF}`);
    assert.match(trigger, /One step per verified failure, two steps at most/, `${root}: the step limit stays in the entry`);
    for (const heading of ["Tiers", "Roles", "Jobs", "Rules"]) assert.ok(!section(skill, heading).includes(REF), `${root}: ## ${heading} never loads ${REF}`);
    for (const [heading, kept] of FIRST_ASSIGNMENT) assert.match(section(skill, heading), kept, `${root}: ## ${heading} keeps ${kept}`);

    const ref = readFileSync(`${dir}/${root}/routing/${REF}`, "utf8");
    for (const phrase of PROCEDURE) {
      assert.ok(!skill.includes(phrase), `${root}: no second inline copy of "${phrase}" in the entry file`);
      assert.ok(ref.includes(phrase), `${root}: ${REF} keeps "${phrase}"`);
    }
    assert.match(ref, /only a failed check or a rejected review counts, not a hunch/, `${root}: the reference keeps the verified-failure requirement`);
    assert.match(ref, /Escalation never reaches the strongest tier on its own\./, `${root}: the reference keeps the strongest-tier stop`);

    for (const [file, text] of [[entryPath, skill], [`${dir}/${root}/routing/${REF}`, ref]]) {
      for (const target of targets(text)) {
        const base = target.startsWith("references/") ? `${dir}/${root}/routing` : dirname(file);
        assert.ok(existsSync(resolve(base, target)), `${file} links ${target}, which is installed`);
      }
    }
  }
  assert.deepEqual(entries[0], entries[1], "both mirrors install the same entry file");
  assert.ok(entries[0].length < BEFORE_BYTES, `entry file shrank: ${entries[0].length} B < ${BEFORE_BYTES} B`);
});

// routing/SKILL.md on aimain before #2576, in UTF-8 bytes, the same in both mirrors.
const PM_BEFORE_BYTES = 10493;
const PM_REF = "references/place-pms.md";
// The complete pm-roster.mjs procedure: one phrase per part that only a PM placement batch needs.
const PM_PROCEDURE = [
  "For PMs, use only `~/.onrails/pm-roster.json`.",
  "Keep this regular file outside every Git repo with mode `0600` on POSIX.",
  "Never copy roster rows or placement results into a repo or log.",
  "send all contenders together to `node .agents/skills/routing/scripts/pm-roster.mjs` as a JSON array on stdin.",
  "On failure, place no PMs. An unknown PM or a different account invalidates the batch.",
  "Never fall back to the project profile or the current session's account.",
  "The script considers PMs in priority order, breaking ties in request order.",
  "**Done when** only the returned PMs run, each on its assigned `account`, `channel` and listed resources.",
];

test("AC-2576-1: WHEN the same kit routes an individual build and a batch of PMs THEN only the PM path resolves the complete pm-roster.mjs procedure", () => {
  const dir = install();
  const entries = [];
  for (const root of ROOTS) {
    const entryPath = `${dir}/${root}/routing/SKILL.md`;
    const skill = readFileSync(entryPath, "utf8").replaceAll("\r\n", "\n");
    entries.push(readFileSync(entryPath));

    // The PM path: the References row and the Place PMs trigger both lead to the reference, which is installed.
    const rows = indexed(skill);
    assert.match(rows.get(PM_REF) ?? "", /batch of PMs/, `${root}: the References row loads ${PM_REF} for a PM placement batch`);
    for (const [path, when] of rows) if (path !== PM_REF) assert.doesNotMatch(when, /\bPMs?\b/, `${root}: ${path} is not loaded to place PMs`);
    const trigger = section(skill, "Place PMs");
    assert.match(trigger, /\*\*Placing a batch of PMs\?\*\* Load `references\/place-pms\.md` first/, `${root}: the PM path loads ${PM_REF}`);
    assert.match(trigger, /accounts are a fixed split by job or project/, `${root}: the account split stays in the entry`);
    const refPath = `${dir}/${root}/routing/${PM_REF}`;
    assert.ok(existsSync(refPath), `${root}: ${PM_REF} is installed`);
    const ref = readFileSync(refPath, "utf8");
    for (const phrase of PM_PROCEDURE) {
      assert.ok(!skill.includes(phrase), `${root}: no eager copy of "${phrase}" left in the entry file`);
      assert.ok(ref.includes(phrase), `${root}: ${PM_REF} keeps "${phrase}"`);
    }
    assert.ok(existsSync(`${dir}/${root}/routing/scripts/pm-roster.mjs`), `${root}: the reference's script is installed`);

    // The individual build path: the build row and the sections it reads never reach the roster procedure.
    const jobs = section(skill, "Jobs");
    const build = jobs.split("\n").find((line) => line.startsWith("| Building an issue |")) ?? "";
    assert.match(build, /Fast · \*\*medium\*\*\. The \*\*builder\*\* role\./, `${root}: the build row stays`);
    for (const heading of ["Tiers", "Roles", "Escalation", "Jobs", "Where a job runs", "Rules"]) {
      const text = section(skill, heading);
      assert.ok(!text.includes(PM_REF) && !text.includes("pm-roster"), `${root}: ## ${heading} never loads the PM roster procedure`);
    }

    for (const [file, text] of [[entryPath, skill], [refPath, ref]]) {
      for (const target of targets(text)) {
        const base = target.startsWith("references/") ? `${dir}/${root}/routing` : dirname(file);
        assert.ok(existsSync(resolve(base, target)), `${file} links ${target}, which is installed`);
      }
    }
  }
  assert.deepEqual(entries[0], entries[1], "both mirrors install the same entry file");
  assert.ok(entries[0].length < PM_BEFORE_BYTES, `entry file shrank: ${entries[0].length} B < ${PM_BEFORE_BYTES} B`);
});

test("AC-2677-1: callers that cite routing's \"Escalation\" still reach a section that names the reference", () => {
  const dir = install();
  for (const root of ROOTS) {
    const coordinate = coordinateText(`${dir}/${root}/coordinate`);
    assert.match(coordinate, /an escalation step left under `routing`'s "Escalation"/, `${root}: coordinate still cites the section`);
    const skill = readFileSync(`${dir}/${root}/routing/SKILL.md`, "utf8").replaceAll("\r\n", "\n");
    assert.ok(section(skill, "Escalation").includes(REF), `${root}: the cited section leads to ${REF}`);
  }
});

// routing/SKILL.md on aimain before #2742 slice 3, in UTF-8 bytes, the same in both mirrors.
const WHERE_BEFORE_BYTES = 9547;
const WHERE_REF = "references/where-jobs-run.md";
const JOB_NAMES = ["live", "loop", "cto", "research", "build", "review", "evals", "overnight"];
// The full matrix: one phrase per row or case that only choosing a job's location needs.
const WHERE_MATRIX = [
  "| `loop` | the coordinator the live thread starts | a background sub-agent here, or cloud |",
  "| `cto` | the pyramid, re-plans, schema, API, wireframes | cloud |",
  "Local when it needs a simulator, a device, a signed-in browser, local files or hardware.",
  "Local for \"my own browser\" checks.",
  "| `evals` | behaviour tests of the skills | cloud or locally |",
  "`prefer = \"local\"`, or no cloud sessions in your tool? Everything runs here.",
];

test("AC-12182013-1: WHEN a worker reads routing without choosing where a job runs THEN its entry file is smaller and holds no copy of the location matrix", () => {
  const dir = install();
  const entries = [];
  for (const root of ROOTS) {
    const entryPath = `${dir}/${root}/routing/SKILL.md`;
    const skill = readFileSync(entryPath, "utf8").replaceAll("\r\n", "\n");
    entries.push(readFileSync(entryPath));
    const where = section(skill, "Where a job runs");
    assert.match(where, /\*\*Choosing where a job runs\?\*\* Load `references\/where-jobs-run\.md` first/, `${root}: the trigger stays`);
    assert.doesNotMatch(where, /^\| Job \| What it covers \| Runs \|$/m, `${root}: the matrix header left the entry`);
    for (const phrase of WHERE_MATRIX) assert.ok(!skill.includes(phrase), `${root}: no inline copy of "${phrase}" in the entry file`);
    for (const heading of ["Tiers", "Roles", "Escalation", "Jobs", "Place PMs", "Rules"]) {
      assert.ok(!section(skill, heading).includes(WHERE_REF), `${root}: ## ${heading} never loads ${WHERE_REF}`);
    }
  }
  assert.deepEqual(entries[0], entries[1], "both mirrors install the same entry file");
  assert.ok(entries[0].length < WHERE_BEFORE_BYTES, `entry file shrank: ${entries[0].length} B < ${WHERE_BEFORE_BYTES} B`);
});

test("AC-12182013-2: WHEN choosing where a job runs THEN the entry routes to an installed reference with the cloud preference, the job names and the machine-only cases", () => {
  const dir = install();
  const refs = [];
  for (const root of ROOTS) {
    const entryPath = `${dir}/${root}/routing/SKILL.md`;
    const skill = readFileSync(entryPath, "utf8").replaceAll("\r\n", "\n");
    const rows = indexed(skill);
    assert.match(rows.get(WHERE_REF) ?? "", /choose where a job runs/, `${root}: the References row loads ${WHERE_REF}`);
    for (const [path, when] of rows) if (path !== WHERE_REF) assert.doesNotMatch(when, /where a job runs/i, `${root}: ${path} is not loaded to place a job`);

    // Mandatory inline steps: the cloud preference and the job names callers and `[accounts]` rely on.
    const where = section(skill, "Where a job runs");
    assert.match(where, /Cloud first: `\[sessions\] prefer = "cloud"` in the profile\./, `${root}: the cloud preference stays inline`);
    for (const job of JOB_NAMES) assert.ok(where.includes(`\`${job}\``), `${root}: job name ${job} stays inline`);

    const refPath = `${dir}/${root}/routing/${WHERE_REF}`;
    assert.ok(existsSync(refPath), `${root}: ${WHERE_REF} is installed`);
    const ref = readFileSync(refPath, "utf8");
    refs.push(ref);
    assert.match(ref, /Cloud first: `\[sessions\] prefer = "cloud"` in the profile\. Unattended work runs in a cloud session\. Work that needs this machine runs here\./, `${root}: the reference keeps the cloud preference`);
    for (const job of JOB_NAMES) assert.match(ref, new RegExp(`^\\| \`${job}\` \\|`, "m"), `${root}: the reference has a ${job} row`);
    for (const phrase of WHERE_MATRIX) assert.ok(ref.includes(phrase), `${root}: ${WHERE_REF} keeps "${phrase}"`);

    for (const [file, text] of [[entryPath, skill], [refPath, ref]]) {
      for (const target of targets(text)) {
        const base = target.startsWith("references/") ? `${dir}/${root}/routing` : dirname(file);
        assert.ok(existsSync(resolve(base, target)), `${file} links ${target}, which is installed`);
      }
    }
  }
  assert.equal(refs[0], refs[1], "both mirrors install the same reference");
});

test("AC-12182013-2: callers that cite routing's \"Where a job runs\" still reach a section that names the reference", () => {
  const dir = install();
  for (const root of ROOTS) {
    const callers = [
      readFileSync(`${dir}/${root}/coordinate/references/dispatch.md`, "utf8"),
      readFileSync(`${dir}/${root}/routing/references/accounts.md`, "utf8"),
    ];
    for (const text of callers) assert.match(text, /`routing`,? (under )?"Where a job runs"/, `${root}: the caller still cites the section`);
    const skill = readFileSync(`${dir}/${root}/routing/SKILL.md`, "utf8").replaceAll("\r\n", "\n");
    assert.ok(section(skill, "Where a job runs").includes(WHERE_REF), `${root}: the cited section leads to ${WHERE_REF}`);
  }
});
