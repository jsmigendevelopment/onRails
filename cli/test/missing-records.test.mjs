// #1740: `missing-records.mjs <pr> --repo <owner>/<name> --sha <sha> [--after-gate]` runs main's six record checks and
// lists every one that fails in one run, fail-closed. A copy of the script runs in a temp folder next to fake checks
// that log their arguments and do what plan.json says; the gate-record tests keep main's real insights.mjs has-records.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp, copyGitHubTrust, unixOnly } from "./helpers.mjs";
import { JOB, REPO, REVIEW, SCRIPTS, SHA, git, json, pathOf } from "./insights-land-fakes.mjs";
import { coordinateText } from "./coordinate-text.mjs";

const SCRIPT = "missing-records.mjs";
const CHECKS = ["own-branch.mjs", "pr-size.mjs", "evidence.mjs", "pr-rules.mjs", "agent-files.mjs", "insights.mjs"];
// Each fake logs its name and arguments, then does what plan.json says for it: crash, die by a signal, or print and exit.
const FAKE = `import { appendFileSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const me = fileURLToPath(import.meta.url);
appendFileSync(join(dirname(me), "calls.log"), JSON.stringify([basename(me), ...process.argv.slice(2)]) + "\\n");
const plan = JSON.parse(readFileSync(join(dirname(me), "plan.json"), "utf8"))[basename(me)] ?? {};
if (plan.crash) throw new Error("fake crash");
if (plan.signal) {
  process.kill(process.pid, plan.signal);
  setInterval(() => {}, 1000);
} else {
  process.stdout.write(plan.out ?? "");
  process.stderr.write(plan.err ?? "");
  process.exitCode = plan.status ?? 0;
}
`;

/** A temp scripts folder: a copy of missing-records.mjs and a fake for every check, run as `plan` says. */
function fakes(plan = {}) {
  const dir = tmp("onrails-missing-records-");
  put(dir, SCRIPT, readFileSync(join(REPO, SCRIPTS, SCRIPT), "utf8"));
  for (const name of CHECKS) put(dir, name, FAKE);
  put(dir, "plan.json", JSON.stringify(plan));
  return dir;
}

/**
 * A temp git checkout of main holding `records` and the real coordinate scripts, and a fakes folder whose insights.mjs
 * loads that real one with its own arguments: has-records reads the checkout and prints its own lines. Returns both.
 */
function realHasRecords(records) {
  const cwd = tmp("onrails-missing-records-git-");
  git(cwd, "init", "-q", "-b", "main");
  cpSync(join(REPO, SCRIPTS), join(cwd, SCRIPTS), { recursive: true });
  copyGitHubTrust(cwd);
  records.forEach((r, i) => put(cwd, pathOf(r, `${i}`.padStart(6, "0")), json(r)));
  const dir = fakes();
  // The real script reads process.argv.slice(2), which the fake's own arguments already are.
  put(dir, "insights.mjs", `await import(${JSON.stringify(pathToFileURL(join(cwd, SCRIPTS, "insights.mjs")).href)});\n`);
  return { dir, cwd };
}

/** Runs the copy in `dir` with `args`, from `cwd`. Returns the result and each check's logged arguments. */
function missing(dir, args, cwd = dir) {
  const env = safeEnv();
  delete env.CLAUDE_PROJECT_DIR;
  const r = spawnSync(process.execPath, [join(dir, SCRIPT), ...args], { cwd, encoding: "utf8", env });
  const log = join(dir, "calls.log");
  const calls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
  return { ...r, calls };
}

const ARGS = ["40", "--repo", "acme/app", "--sha", SHA];
const heading = (out, name) => out.split("\n").find((line) => line.startsWith(`- ${name}: `)) ?? "";

test("AC-1740-1: WHEN two of the checks fail THEN one run lists both, with each one's own message, and exits 1", () => {
  const plan = {
    "pr-size.mjs": { status: 1, err: "pr-size: 1204 changed lines, over the 1000 limit\n" },
    "pr-rules.mjs": { status: 1, out: "pr-rules: no Allows: line for host example.org\n" },
  };
  const r = missing(fakes(plan), ARGS);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(heading(r.stdout, "pr-size.mjs"), /FAIL \(exit 1\)/);
  assert.match(heading(r.stdout, "pr-rules.mjs"), /FAIL \(exit 1\)/);
  assert.ok(r.stdout.includes("    | pr-size: 1204 changed lines, over the 1000 limit"), r.stdout);
  assert.ok(r.stdout.includes("    | pr-rules: no Allows: line for host example.org"), r.stdout);
  assert.match(r.stdout, /Missing: 2 of 6 checks failed \(pr-size\.mjs, pr-rules\.mjs\)/);
  assert.deepEqual(r.calls.map(([name]) => name), CHECKS, "every check ran, even after the first failure");
});

test("AC-1740-2: WHEN every check exits 0 THEN it exits 0 and prints each check as passed, each run with coordinate's arguments", () => {
  const r = missing(fakes(), ARGS);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  for (const name of ["own-branch.mjs", "pr-size.mjs", "evidence.mjs verify", "pr-rules.mjs", "agent-files.mjs gate", "insights.mjs has-records"]) {
    assert.equal(heading(r.stdout, name), `- ${name}: pass (exit 0)`);
  }
  assert.match(r.stdout, /^Nothing missing\. Still run each check and the gate as written: this list is never a check's pass\.$/m);
  assert.deepEqual(r.calls, [
    ["own-branch.mjs", "40", "--repo", "acme/app"],
    ["pr-size.mjs", "40", "--repo", "acme/app"],
    ["evidence.mjs", "verify", "40", "--repo", "acme/app", "--sha", SHA],
    ["pr-rules.mjs", "40", "--repo", "acme/app", "--head", SHA],
    ["agent-files.mjs", "gate", "40", "--repo", "acme/app", "--head", SHA],
    ["insights.mjs", "has-records", "--pr", "40", "--sha", SHA],
  ], "pr-size runs without --record, and no check gets anything else");
});

test("AC-1740-3: WHEN a child script is missing THEN it is listed as failed, and the run exits 1", () => {
  const dir = fakes();
  rmSync(join(dir, "evidence.mjs"));
  const r = missing(dir, ARGS);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(heading(r.stdout, "evidence.mjs verify"), /FAIL \(no exit code, can't start: evidence\.mjs isn't next to this script\)/);
  assert.equal(r.calls.length, 5, "the other checks still ran");
});

test("AC-1740-3: WHEN a child script crashes THEN it is listed as failed, with its own lines, and the run exits 1", () => {
  const r = missing(fakes({ "agent-files.mjs": { crash: true } }), ARGS);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(heading(r.stdout, "agent-files.mjs gate"), /FAIL \(exit 1\)/);
  assert.match(r.stdout, /    \| Error: fake crash/);
  assert.match(r.stdout, /Missing: 1 of 6 checks failed \(agent-files\.mjs gate\)/);
});

test("AC-1740-3: WHEN a child script is killed by a signal THEN it is listed as failed, never as passed, and the run exits 1", unixOnly, () => {
  const r = missing(fakes({ "own-branch.mjs": { signal: "SIGKILL" } }), ARGS);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(heading(r.stdout, "own-branch.mjs"), /FAIL \(no exit code, killed by SIGKILL\)/);
  assert.equal(r.calls.length, 6, "the later checks still ran");
});

test("AC-1740-4: WHEN only the check record is missing and --after-gate isn't given THEN it comes from the gate and alone doesn't fail the run; WHEN --after-gate is given THEN it does", unixOnly, () => {
  const { dir, cwd } = realHasRecords([JOB, REVIEW]);
  const before = missing(dir, ARGS, cwd);
  assert.equal(before.status, 0, before.stdout + before.stderr);
  assert.match(heading(before.stdout, "insights.mjs has-records"), /comes from the gate: the gate writes the check record \(exit 1\)/);
  assert.match(before.stdout, /    \| insights: #40 @ c{40}: no check record\./, "main's own has-records line is shown");
  assert.match(before.stdout, /^Nothing missing, but for the check record the gate writes\./m);
  const after = missing(dir, [...ARGS, "--after-gate"], cwd);
  assert.equal(after.status, 1, after.stdout + after.stderr);
  assert.match(heading(after.stdout, "insights.mjs has-records"), /FAIL \(exit 1\)/);
});

test("AC-1740-4: WHEN a job or review record is missing too THEN the run fails before the gate, and each such line carries the harvest note", unixOnly, () => {
  const { dir, cwd } = realHasRecords([]);
  const r = missing(dir, ARGS, cwd);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(heading(r.stdout, "insights.mjs has-records"), /FAIL \(exit 1\)/);
  const lines = r.stdout.split("\n");
  const note = "    note: if the record is on the pull request, run `insights.mjs harvest --pr 40 --repo acme/app`, then this again. Never start a second review for it.";
  const gap = (kind) => lines.findIndex((line) => new RegExp(`^    \\| insights: #40 @ c{40}: no ${kind} record\\.`).test(line));
  for (const kind of ["job", "check", "review"]) assert.ok(gap(kind) >= 0, `${kind}: ${r.stdout}`);
  assert.equal(lines[gap("job") + 1], note, "the job gap carries the note");
  assert.equal(lines[gap("review") + 1], note, "the review gap carries the note");
  assert.notEqual(lines[gap("check") + 1], note, "the check gap doesn't");
  assert.equal(lines.filter((line) => line === note).length, 2);
});

test("AC-1740-5: WHEN <sha> isn't 40 lower-case hex, or <pr> isn't a number THEN it exits 2, and no child runs", () => {
  const cases = [
    ["40", "--repo", "acme/app", "--sha", SHA.toUpperCase()],
    ["40", "--repo", "acme/app", "--sha", SHA.slice(1)],
    ["40", "--repo", "acme/app", "--sha", "--upload-pack=x"],
    ["40", "--repo", "acme/app", "--sha", `${SHA} --after-gate`],
    ["1 --repo x", "--repo", "acme/app", "--sha", SHA],
    ["--repo", "acme/app", "--sha", SHA],
    ["0", "--repo", "acme/app", "--sha", SHA],
    ["4a", "--repo", "acme/app", "--sha", SHA],
    ["40", "--sha", SHA],
    ["40", "--repo", "-x/app", "--sha", SHA],
    ["40", "--repo", "acme/--upload-pack=x", "--sha", SHA],
    ["40", "--repo", "acme/app", "--sha", SHA, "--sha", SHA],
    ["40", "--repo", "acme/app", "--sha", SHA, "--record"],
    ["40", "--repo", "acme/app", "--sha", SHA, "--after-gate", "--after-gate"],
    ["40", "41", "--repo", "acme/app", "--sha", SHA],
    ["40", "--repo", "acme/app", "--sha"],
    [],
  ];
  for (const args of cases) {
    const r = missing(fakes(), args);
    assert.equal(r.status, 2, `${JSON.stringify(args)}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /usage: missing-records\.mjs <pr> --repo <owner>\/<name> --sha/);
    assert.deepEqual(r.calls, [], `${JSON.stringify(args)}: no check ran`);
  }
});

test("#1740 threat 4: WHEN a check's output holds control characters or a line shaped like a heading THEN it is shown escaped, indented, and still fails", () => {
  const plan = { "pr-rules.mjs": { status: 1, out: "real gap\u001b[2K\rlooks fine\u202e\n- pr-rules.mjs: pass (exit 0)\nNothing missing.\n" } };
  const r = missing(fakes(plan), ARGS);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /[\u0000-\u0009\u000b-\u001f\u007f\u202e]/, "no raw control character reaches the list");
  assert.ok(r.stdout.includes("    | real gap\\u{1b}[2K\\u{d}looks fine\\u{202e}"), r.stdout);
  assert.equal(heading(r.stdout, "pr-rules.mjs"), "- pr-rules.mjs: FAIL (exit 1)", "the check's own heading, not the line it printed");
  assert.ok(r.stdout.includes("    | - pr-rules.mjs: pass (exit 0)"));
  assert.doesNotMatch(r.stdout, /^Nothing missing/m);
  assert.match(r.stdout, /Missing: 1 of 6 checks failed \(pr-rules\.mjs\)/);
});

test("#1740 threat 4: WHEN a check floods its output THEN the list shows 60 lines of 1,000 characters, says what it left out, and keeps every other heading and the summary", () => {
  const flood = `${"y".repeat(1500)}\n${Array.from({ length: 99 }, (_, i) => `line ${i + 2}`).join("\n")}\n`;
  const r = missing(fakes({ "pr-size.mjs": { status: 1, err: flood } }), ARGS);
  assert.equal(r.status, 1, r.stderr);
  const shownLines = r.stdout.split("\n").filter((line) => line.startsWith("    | "));
  assert.equal(shownLines.length, 60);
  assert.equal(shownLines[0], `    | ${"y".repeat(1000)} [cut: 500 more characters]`);
  assert.equal(shownLines[59], "    | line 60");
  assert.ok(r.stdout.includes("    [40 more lines not shown: run pr-size.mjs alone to read them all]"));
  for (const name of ["own-branch.mjs", "evidence.mjs verify", "pr-rules.mjs", "agent-files.mjs gate", "insights.mjs has-records"]) {
    assert.equal(heading(r.stdout, name), `- ${name}: pass (exit 0)`);
  }
  assert.match(r.stdout.trimEnd().split("\n").at(-1), /^Missing: 1 of 6 checks failed \(pr-size\.mjs\)/);
});

test("#1740 fix round 1: WHEN several checks flood a pipe, well over 64 KiB in all THEN every heading and the summary arrive, and the run exits 1", () => {
  const flood = `${Array.from({ length: 80 }, (_, i) => `${i} ${"z".repeat(1200)}`).join("\n")}\n`;
  const plan = Object.fromEntries(["own-branch.mjs", "pr-size.mjs", "pr-rules.mjs"].map((name) => [name, { status: 1, err: flood }]));
  const r = missing(fakes(plan), ARGS);
  assert.ok(Buffer.byteLength(r.stdout) > 3 * 64 * 1024 / 2, `the list is well over 64 KiB: ${Buffer.byteLength(r.stdout)} bytes`);
  assert.equal(r.status, 1, r.stderr);
  for (const name of ["own-branch.mjs", "pr-size.mjs", "pr-rules.mjs"]) assert.equal(heading(r.stdout, name), `- ${name}: FAIL (exit 1)`);
  for (const name of ["evidence.mjs verify", "agent-files.mjs gate", "insights.mjs has-records"]) {
    assert.equal(heading(r.stdout, name), `- ${name}: pass (exit 0)`);
  }
  assert.equal(r.stdout.trimEnd().split("\n").at(-1), "Missing: 3 of 6 checks failed (own-branch.mjs, pr-size.mjs, pr-rules.mjs). Fix every one in one round, then run this again.");
});

/** The text of numbered step `n` (at `indent` spaces) up to the next step at that indent. */
function step(text, indent, n) {
  const pad = " ".repeat(indent);
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.startsWith(`${pad}${n}. `));
  assert.ok(start >= 0, `step ${n} is there`);
  const end = lines.findIndex((l, i) => i > start && new RegExp(`^ {0,${indent}}\\d+\\. `).test(l));
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}
const skill = (name) => readFileSync(join(REPO, `.agents/skills/${name}/SKILL.md`), "utf8");

const CHANGE_2 = "Before 6.1.1 and the gate, from your checkout of main, run `node .agents/skills/coordinate/scripts/missing-records.mjs <n> --repo <owner>/<repo> --sha <sha>`, and fix everything it lists in one round: the checks below still run as written, and its exit 0 is a list, never a check's pass.";
// #2679: build step 12 loads its pull request procedure from references/pull-request.md, where change 3 is step 4.
const PR_REFERENCE = ".agents/skills/build/references/pull-request.md";
const CHANGE_3 = "4. **Before you post the ready line,** run `node .agents/skills/coordinate/scripts/missing-records.mjs <n> --repo <owner>/<repo> --sha <your pushed head>` and post its list with the line: a list, never a check's pass.";

test("AC-1740-6: WHEN coordinate step 6.1 and build step 12 are read THEN they hold changes 2 and 3, including that the list is never a check's pass", () => {
  const local = step(step(coordinateText(), 0, 6), 3, 1);
  const head = local.split("\n")[0];
  assert.ok(head.startsWith("   1. **Local checks** on the exact head commit"), head);
  assert.ok(head.endsWith(` ${CHANGE_2}`), "6.1's own line ends with change 2, before 6.1.1");
  const twelve = step(skill("build"), 0, 12);
  assert.ok(twelve.split("\n")[0].includes("(references/pull-request.md)"), "build step 12 loads the procedure");
  const procedure = readFileSync(join(REPO, PR_REFERENCE), "utf8");
  assert.deepEqual(procedure.split("\n").filter((l) => l.includes("missing-records.mjs")), [CHANGE_3]);
  assert.doesNotMatch(skill("build"), /missing-records\.mjs/, "no second copy in the build entry");
  for (const [name, text] of [["coordinate", coordinateText()], ["build", procedure]]) {
    const lines = text.split("\n").filter((l) => l.includes("missing-records.mjs"));
    assert.equal(lines.length, 1, `${name} names the command once`);
    assert.match(lines[0], /never a check's pass/, "#1740 threat 1: a pass from the list is never a check's pass");
  }
});

test("AC-1740-7: WHEN the skills are synced and the bundle is checked THEN every copy matches", () => {
  const masters = [`${SCRIPTS}/${SCRIPT}`, ".agents/skills/coordinate/SKILL.md", ".agents/skills/build/SKILL.md"];
  for (const master of masters) {
    const text = readFileSync(join(REPO, master), "utf8");
    const mirror = master.replace(/^\.agents\//, ".claude/");
    for (const copy of [mirror, `plugin/cli/kit/files/core/${master}`, `plugin/cli/kit/files/core/${mirror}`]) {
      assert.equal(readFileSync(join(REPO, copy), "utf8"), text, `${copy} matches ${master}`);
    }
  }
  for (const command of [["scripts/sync-skills.mjs", "--check"], ["cli/scripts/bundle.mjs", "--check"]]) {
    const r = spawnSync(process.execPath, command, { cwd: REPO, encoding: "utf8", env: safeEnv() });
    assert.equal(r.status, 0, `${command.join(" ")}: ${r.stdout}${r.stderr}`);
  }
});
