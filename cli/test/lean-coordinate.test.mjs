import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

// #2743 slice 5: the GitHub API recovery details load only when the rate check finds the budget low or spent.
// The checked-in plugin CLI carries the bundled core kit, so this installs what a person gets and reads both mirrors.
const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
// coordinate/SKILL.md on aimain d595d40c, before the recovery details moved out: the whole file and the section.
const BEFORE_BYTES = 94224;
const BEFORE_SECTION_BYTES = 2544;
// coordinate/SKILL.md and its step 7 on aimain d595d40, before the conflict handling moved out.
const BEFORE_STEP7_BYTES = 8402;
const REFERENCE_ROW = /^\| `references\/merge-conflicts\.md` \| Step 7, merging main into a branch: the merge conflicts, or both sides changed `CHANGELOG\.md`\. Never for a branch already level with main\. \|$/m;

/** Relative Markdown link targets in a text, resolved against the folder of `path` (repo-relative, posix). */
function links(path, text) {
  return [...text.matchAll(/\]\((?!https?:|#)([^)#\s]+)/g)].map((m) => posix.normalize(posix.join(dirname(path), m[1])));
}

/** A `## ` section of a Markdown file, heading included, up to the next `## `. */
function section(text, heading) {
  const start = text.indexOf(`\n## ${heading}\n`);
  assert.ok(start >= 0, `found section ${heading}`);
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start + 1, end < 0 ? text.length : end + 1);
}

/** Step 7 of the coordinate loop: its first line and its sub-bullets, up to step 8. */
function step7(entry) {
  const start = entry.indexOf("\n7. **Merge through one queue,**");
  assert.ok(start > 0, "found coordinate step 7");
  return entry.slice(start + 1, entry.indexOf("\n8. ", start));
}

function install() {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  return dir;
}

test("AC-12182020-1: WHEN a worker reads coordinate without the special task THEN its initial SKILL.md uses fewer bytes and omits the full walkthrough", () => {
  const dir = install();
  for (const root of [".agents/skills", ".claude/skills"]) {
    const entryPath = `${root}/coordinate/SKILL.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const api = section(entry, "Go easy on the GitHub API");
    // The trigger stays: the rate check and both conditions it watches for.
    assert.match(api, /\*\*Check `gh api rate_limit` before a sweep\.\*\*/, entryPath);
    assert.match(api, /\*\*Under 20% left on either:\*\* start no new builders and sweep every 30 minutes, as "Low or exhausted API"/, entryPath);
    assert.match(api, /\*\*Rate-limited:\*\* `remaining` is 0 on either, or any `gh` call fails with a rate-limit 403 or 429\. Switch to local mode/, entryPath);
    assert.match(api, /until the later of the two `reset` times\.[^\n]*an ℹ️ FYI with that time\./, `${entryPath} keeps the reset-time report`);
    // The walkthrough is gone from the entry: the timer mechanics and the secondary limit.
    assert.doesNotMatch(entry, /T interval 30|T interval 10|A repeating timer: only on `changed`/, `${entryPath} carries no timer walkthrough`);
    assert.doesNotMatch(entry, /retry-after/, `${entryPath} carries no secondary-limit detail`);
    // Smaller, in the section and in the whole file.
    assert.ok(Buffer.byteLength(api, "utf8") < BEFORE_SECTION_BYTES, `${entryPath} API section is under ${BEFORE_SECTION_BYTES} B`);
    assert.ok(Buffer.byteLength(entry, "utf8") < BEFORE_BYTES, `${entryPath} is under ${BEFORE_BYTES} B`);
  }
});

test("AC-12182020-2: WHEN the existing rate check detects low remaining capacity or exhaustion THEN the entry point routes to readable instructions preserving the 20% threshold, reset time reporting and local-cache handoff", () => {
  const dir = install();
  for (const root of [".agents/skills", ".claude/skills"]) {
    const entryPath = `${root}/coordinate/SKILL.md`;
    const reference = `${root}/coordinate/references/local-mode.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const api = section(entry, "Go easy on the GitHub API");
    // Both the low line and the spent line link the reference, and the link resolves to an installed file.
    for (const trigger of ["**Under 20% left on either:**", "**Rate-limited:**"]) {
      const route = api.split("\n").find((l) => l.includes(trigger));
      assert.ok(route, `${entryPath} has the ${trigger} line`);
      assert.ok(links(entryPath, route).includes(reference), `${entryPath} ${trigger} routes to ${reference}`);
      assert.match(route, /"Low or exhausted API"/);
    }
    assert.ok(exists(dir, reference), `${reference} is installed`);
    // The cache handoff stays a mandatory inline step, and the References table loads the file for both conditions.
    assert.match(api, /\*\*Save each sweep's lists\*\* where local mode reads them: the cache in `board\.md`, "Render"\./);
    assert.match(entry, /^\| `references\/local-mode\.md` \| [^|]*GitHub's API is rate-limited or under 20% left\. \|$/m);
    // The reference holds the full procedure.
    const ref = readFileSync(`${dir}/${reference}`, "utf8");
    const low = section(ref, "Low or exhausted API");
    assert.match(low, /\*\*Under 20% left\*\* on `resources\.core` or `resources\.graphql`: not local mode yet\. Sweep every 30 minutes and start no new builders: `T interval 30`\. Back above 20%: `T interval 10`\./);
    assert.match(low, /A repeating timer: only on `changed`, stop it and arm one at the new interval/);
    assert.match(low, /the later of the two `reset` times, or, for a secondary limit, `retry-after` seconds after the failed call/);
    assert.match(low, /an ℹ️ FYI with that reset time/);
    assert.match(low, /\*\*Hand off through the local cache:\*\* every sweep saves its lists \(`<project>-issues\.json` and `<project>-prs\.json`\)/);
    // Its own link to the report rule resolves too.
    for (const target of links(reference, low)) assert.ok(exists(dir, target), `${reference} links ${target}, which is installed`);
  }
});

test("AC-12182016-1: WHEN a worker reads coordinate without the special task THEN its initial SKILL.md uses fewer bytes and omits the full walkthrough", () => {
  const dir = install();
  for (const root of [".agents/skills", ".claude/skills"]) {
    const entryPath = `${root}/coordinate/SKILL.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const step = step7(entry);
    assert.ok(Buffer.byteLength(entry, "utf8") < BEFORE_BYTES, `${entryPath} is smaller than ${BEFORE_BYTES} B`);
    assert.ok(Buffer.byteLength(step, "utf8") < BEFORE_STEP7_BYTES, `${entryPath} step 7 is smaller than ${BEFORE_STEP7_BYTES} B`);
    // The trigger stays: the catch-up bullet still names the conflict and CHANGELOG cases.
    assert.match(step, /\*\*The merge conflicts, or both sides changed `CHANGELOG\.md`\?\*\* Read \[references\/merge-conflicts\.md\]/, entryPath);
    // The long examples are gone from the entry, so a move that left both copies inline fails here.
    assert.doesNotMatch(entry, /manifest-merge\.mjs <base> <ours> <theirs>|`git show :1:`/, `${entryPath} carries no manifest merge example`);
    assert.doesNotMatch(entry, /union keeps the old wording next to the new|a removed entry comes back/, `${entryPath} carries no union walkthrough`);
    assert.doesNotMatch(entry, /^ {3}- \*\*Where `\.gitattributes` has `CHANGELOG\.md merge=union`/m, `${entryPath} has no union bullet`);
  }
});

test("AC-12182016-2: WHEN the existing branch comparison calls for conflict handling THEN the entry point routes to readable instructions preserving the conflict ownership rules, no force-push and CHANGELOG union verification", () => {
  const dir = install();
  for (const root of [".agents/skills", ".claude/skills"]) {
    const entryPath = `${root}/coordinate/SKILL.md`;
    const reference = `${root}/coordinate/references/merge-conflicts.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const bullet = step7(entry).split("\n").find((l) => l.includes("**Base behind main?**"));
    assert.ok(bullet, `${entryPath} step 7 keeps the catch-up bullet`);
    // The mandatory steps stay inline: merge commit, no rebase or force-push, step 6.1 again, carry.
    assert.match(bullet, /merge main into the branch \(a merge commit: never rebase or force-push a checked branch\), then run step 6\.1 again on that merge commit/);
    assert.match(bullet, /carries over to it only through `carry`/);
    // The pointer resolves to an installed file, and the References table loads it only on that condition.
    assert.ok(links(entryPath, bullet).includes(reference), `${entryPath} step 7 links ${reference}`);
    assert.ok(exists(dir, reference), `${reference} is installed`);
    assert.match(entry, REFERENCE_ROW, `${entryPath} indexes the reference`);
    // The reference holds the conflict ownership rules, no force-push and the CHANGELOG union check.
    const ref = readFileSync(`${dir}/${reference}`, "utf8");
    assert.match(ref, /never a rebase or a force-push of a checked branch/);
    assert.match(ref, /\*\*You fix the manifest only\.\*\* A merge that conflicts only in `plugin\/cli\/kit\/manifest\.json`\? Write that file from `manifest-merge\.mjs` \(`node \.agents\/skills\/coordinate\/scripts\/manifest-merge\.mjs <base> <ours> <theirs>`/);
    assert.match(ref, /Any other conflict goes back to the branch's lane, as today\./);
    assert.match(ref, /\*\*A conflict fix is a code change\.\*\* `carry` sends the merge commit back to review/);
    assert.match(ref, /\*\*Where `\.gitattributes` has `CHANGELOG\.md merge=union`,\*\* that file never stops the merge/);
    assert.match(ref, /check the merged `CHANGELOG\.md` once for an entry reworded or removed/);
    assert.match(ref, /Keep only the newer wording, and drop the removed entry\./);
  }
});

test("AC-12182016-2: WHEN the kit is checked in THEN both repo mirrors carry the same entry and reference", () => {
  const repo = fileURLToPath(new URL("../..", import.meta.url));
  for (const file of ["SKILL.md", "references/merge-conflicts.md"]) {
    const master = readFileSync(`${repo}/.agents/skills/coordinate/${file}`, "utf8");
    assert.equal(readFileSync(`${repo}/.claude/skills/coordinate/${file}`, "utf8"), master, `.claude copy of ${file}`);
  }
});

// #2740 slice 5: the cloud decision packet procedure loads only when the loop dispatches a cloud job.
const ROOTS = [".agents/skills", ".claude/skills"];
const REFERENCE = "references/cloud-packet.md";
// The loop's step 2 ("Pick work") on aimain d595d40, in UTF-8 bytes, before the packet procedure moved.
const BEFORE_STEP_BYTES = 9397;
// Detail only a cloud dispatch needs: none of it may stay inline.
const PACKET_DETAILS = [
  "Cloud briefs carry a decision packet (#2068).",
  "It holds decisions and opaque `r-` references only: never the library's name, slugs or paths.",
  "A job that needs more reports an access gap.",
];

/** The loop's step 2, from "2. **Pick work.**" up to step 3. */
function pickWork(entry) {
  const loop = entry.split("\n## The loop\n")[1] ?? "";
  return loop.split(/^2\. \*\*Pick work\.?\*\*/m)[1]?.split(/^3\. /m)[0] ?? "";
}

/** The References table: path → its "Load when" text. */
function indexed(entry) {
  const table = entry.split(/^## References$/m)[1]?.split(/^## /m)[0] ?? "";
  return new Map([...table.matchAll(/^\| `([^`]+)` \| (.+) \|$/gm)].map((m) => [m[1], m[2]]));
}

test("AC-12182005-1: WHEN a worker reads coordinate without the special task THEN its initial SKILL.md uses fewer bytes and omits the full walkthrough", () => {
  const dir = install();
  for (const root of ROOTS) {
    const entry = readFileSync(`${dir}/${root}/coordinate/SKILL.md`, "utf8");
    const step = pickWork(entry);
    assert.ok(step, `${root}: found step 2`);
    const bytes = Buffer.byteLength(`2. **Pick work.**${step}`, "utf8");
    assert.ok(bytes < BEFORE_STEP_BYTES, `${root}: step 2 is ${bytes} B, under ${BEFORE_STEP_BYTES} B`);
    assert.match(step, /^ {3}- \*\*Dispatching a cloud job\?\*\* Load `references\/cloud-packet\.md` first/m, `${root}: the trigger stays in step 2`);
    for (const detail of PACKET_DETAILS) assert.ok(!entry.includes(detail), `${root}: no inline copy of "${detail}"`);
  }
});

test("AC-12182005-2: WHEN preparing a cloud brief for a job with no library access THEN the entry point routes to readable instructions preserving the packet command, opaque references only and access-gap outcome", () => {
  const dir = install();
  for (const root of ROOTS) {
    const entry = readFileSync(`${dir}/${root}/coordinate/SKILL.md`, "utf8");
    assert.match(indexed(entry).get(REFERENCE) ?? "", /^Step 2: dispatching a cloud job/, `${root}: the References row loads ${REFERENCE}`);
    const path = posix.join(root, "coordinate", REFERENCE);
    assert.ok(exists(dir, path), `${path} is installed`);
    const ref = readFileSync(`${dir}/${path}`, "utf8");
    assert.ok(ref.includes("`node .agents/skills/research/scripts/research-lookup.mjs packet \"<the issue's open questions>\" --task <owner>/<repo>#<n>`"), `${path}: the packet command`);
    assert.ok(ref.includes("Paste the JSON into the brief"), `${path}: the packet goes in the brief`);
    assert.ok(ref.includes(PACKET_DETAILS[1]), `${path}: opaque references only`);
    assert.ok(ref.includes(PACKET_DETAILS[2]), `${path}: the access-gap outcome`);
    // The script the command runs is installed beside the skills.
    assert.ok(exists(dir, posix.join(root, "research/scripts/research-lookup.mjs")), `${root}: research-lookup.mjs is installed`);
  }
});

// #2741 slice 5: the test deploy procedure loads only at step 8, after a merge. #2763 moved it out of the entry;
// #2943 slice 3 then folded it into references/merge.md (steps 7 to 9), which is where these checks follow it.
// The loop's step 8 on aimain d595d40c, in UTF-8 bytes, before the procedure moved out.
const BEFORE_STEP8_BYTES = 1818;
const DEPLOY_REFERENCE = "references/merge.md";
// Walkthrough detail only the deploy needs: none of it may stay inline in the entry.
const DEPLOY_DETAILS = [
  "git pull --ff-only",
  "it deploys only a clean checkout at `origin/main`",
  "board.mjs uplink deploy",
  "bootstrap-check --record first_test_deploy",
];

/** Step 8 of the coordinate loop, up to step 9. */
function step8(entry) {
  const start = entry.indexOf("\n8. **Deploy main to test**");
  assert.ok(start > 0, "found coordinate step 8");
  return entry.slice(start + 1, entry.indexOf("\n9. ", start));
}

/** Step 8 of references/merge.md, up to step 9. */
function deployStep(ref) {
  const start = ref.indexOf("\n8. **After the merge, deploy main to test**");
  assert.ok(start > 0, "found step 8 in the merge reference");
  return ref.slice(start + 1, ref.indexOf("\n9. ", start));
}

test("AC-12182010-1: WHEN a worker reads coordinate without the special task THEN its initial SKILL.md uses fewer bytes and omits the full walkthrough", () => {
  const dir = install();
  for (const root of ROOTS) {
    const entry = readFileSync(`${dir}/${root}/coordinate/SKILL.md`, "utf8");
    const step = step8(entry);
    // The trigger stays: deploy main to test, from the session, never a workflow, then the smoke check.
    assert.match(step, /^8\. \*\*Deploy main to test\*\* from the session, never a workflow, then `qa` smoke mode/, `${root}: the trigger stays`);
    assert.ok(Buffer.byteLength(step, "utf8") < BEFORE_STEP8_BYTES, `${root}: step 8 is under ${BEFORE_STEP8_BYTES} B`);
    assert.ok(Buffer.byteLength(entry, "utf8") < BEFORE_BYTES, `${root}: SKILL.md is under ${BEFORE_BYTES} B`);
    // The walkthrough is gone from the whole entry, so a move that left both copies inline fails here.
    for (const detail of DEPLOY_DETAILS) assert.ok(!entry.includes(detail), `${root}: no inline copy of "${detail}"`);
  }
});

test("AC-12182010-2: WHEN a merge needs deployment to a test host THEN the entry point routes to readable instructions preserving the test-only boundary, failure reporting and existing smoke handoff", () => {
  const dir = install();
  for (const root of ROOTS) {
    const entry = readFileSync(`${dir}/${root}/coordinate/SKILL.md`, "utf8");
    // Step 8 names the reference, the reference is installed and the References table loads it for step 8.
    assert.ok(step8(entry).includes(`(\`${DEPLOY_REFERENCE}\`)`), `${root}: step 8 points at ${DEPLOY_REFERENCE}`);
    assert.match(indexed(entry).get(DEPLOY_REFERENCE) ?? "", /^Loop steps 7 to 9\./, `${root}: the References row covers step 8`);
    const path = posix.join(root, "coordinate", DEPLOY_REFERENCE);
    assert.ok(exists(dir, path), `${path} is installed`);
    // The test-only boundary: inline in the entry's rules, and test-only in the reference.
    assert.match(section(entry, "Rules"), /Never deploy to production or launch\./, `${root}: the entry keeps the production rule`);
    const step = deployStep(readFileSync(`${dir}/${path}`, "utf8"));
    assert.ok(step.includes("deploy main to test** from the session, never from a workflow."), `${path}: test host only, never a workflow`);
    assert.ok(step.includes("`pnpm deploy:test` on the web pack: it deploys only a clean checkout at `origin/main`, smoke-tests it and rolls back on a failure"), `${path}: the test deploy script`);
    assert.ok(step.includes("a pack with no deploy script names the command in its `PACK.md`"), `${path}: a pack with no deploy script`);
    // Failure reporting and the existing smoke handoff.
    assert.ok(step.includes('Then start a fresh agent with "**Use the `qa` skill, smoke mode.**"'), `${path}: the smoke handoff`);
    assert.ok(step.includes("A failed deploy or smoke is a bug issue."), `${path}: failure reporting`);
    assert.ok(step.includes("(skip failed or rolled-back deploys)"), `${path}: a failed deploy records no uplink`);
    // The script the uplink runs is installed beside the reference.
    assert.ok(exists(dir, posix.join(root, "coordinate/scripts/board.mjs")), `${root}: board.mjs is installed`);
  }
});

// #2736 slice 4: supervisor setup loads only when Start step 1 arms or recovers it. A normal sweep with a live
// supervisor reads SKILL.md and timers.md up to its stop line; the supervisor's tag, schedule and alive check sit past it.
// coordinate/SKILL.md on aimain ea94b82e, before this slice, in UTF-8 bytes (reported, not a cap: the route adds a line).
const BEFORE_SKILL_BYTES = 11711;
const TIMERS = "references/timers.md";
const STOP_LINE = "**A sweep timer firing stops here.**";
// Supervisor setup that only arming or recovering needs: none of it may sit in the default read.
const SUPERVISOR_DETAILS = [
  "make a tag, `sup-<UTC time>`",
  "Set an hourly recurring scheduled task",
  "*\"Supervisor <tag>: run `timer.mjs supervise`. On `restart`, run `coordinate`. Otherwise do nothing.\"*",
  "`T supervisor-armed <kind> <tag>+<tool's id>`",
  "Only a task that outlives this session counts.",
];

/** Start step 1 of the coordinate entry, its sub-bullets included, up to step 2. */
function startStep1(entry) {
  const start = entry.indexOf("\n1. **One sweep timer**");
  assert.ok(start > 0, "found Start step 1");
  return entry.slice(start + 1, entry.indexOf("\n2. **Pick the mode.**", start));
}

test("AC-12181909-1: WHEN Start step 1 needs to arm or recover the supervisor THEN the installed skill points to the supervisor tag, recurring schedule and alive check", () => {
  const dir = install();
  for (const root of ROOTS) {
    const entryPath = `${root}/coordinate/SKILL.md`;
    const reference = posix.join(root, "coordinate", TIMERS);
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const route = startStep1(entry).split("\n").find((l) => l.includes("**Arming or recovering the supervisor?**"));
    assert.ok(route, `${entryPath}: Start step 1 has the arm-or-recover trigger`);
    // The link resolves to an installed file, and the References table loads it for the supervisor.
    assert.ok(links(entryPath, route).includes(reference), `${entryPath}: the trigger links ${reference}`);
    assert.ok(exists(dir, reference), `${reference} is installed`);
    assert.match(indexed(entry).get(TIMERS) ?? "", /the supervisor/, `${entryPath}: the References row covers the supervisor`);
    assert.match(route, /`sup-<UTC time>` tag, the hourly recurring task and the `T supervise` alive check/, entryPath);
    // Past the stop line, the reference holds every arm and recover step the trigger names.
    const ref = readFileSync(`${dir}/${reference}`, "utf8");
    const at = ref.indexOf(STOP_LINE);
    assert.ok(at > 0, `${reference} has its stop line`);
    const past = ref.slice(at);
    for (const detail of SUPERVISOR_DETAILS) assert.ok(past.includes(detail), `${reference}: ${detail}`);
    assert.match(past, /run `T supervise`\. `restart`: this session died with work left, so run `coordinate` from the top/, `${reference}: recovery`);
    assert.match(past, /Run `T supervise` first, and arm one only when it prints `stopped`: anything else means one is live\./, `${reference}: the alive check before arming`);
    assert.match(past, /\*\*Started by the supervisor below Full:\*\* run loop step 1's presence and hard-stop checks before you arm anything\./, `${reference}: the hard-stop check on a restart`);
    assert.match(past, /\*\*Done when\*\* `T status` prints `live` and, on Full, `T supervise` prints `alive`/, `${reference}: done when`);
  }
});

test("AC-12181909-2: WHEN the agent handles a normal sweep with a live supervisor THEN the default read omits the detailed walkthrough and retains the sweep timer, hard-stop checks and cancellation instructions", (t) => {
  const dir = install();
  for (const root of ROOTS) {
    const entryPath = `${root}/coordinate/SKILL.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const ref = readFileSync(`${dir}/${posix.join(root, "coordinate", TIMERS)}`, "utf8");
    const firing = ref.slice(0, ref.indexOf(STOP_LINE) + STOP_LINE.length);
    const step = startStep1(entry);
    // The sweep timer and its cancellation stay in the main steps.
    assert.match(step, /^1\. \*\*One sweep timer\*\* every 10 minutes, plus the supervisor on Full \(`references\/timers\.md`\)\./, entryPath);
    assert.match(step, /\*\*To stop:\*\* cancel each by the tool's id, then `T cancelled` and `T supervisor-cancelled`\./, `${entryPath}: cancellation`);
    assert.match(step, /\*\*Done when\*\* `T status` prints `live`\./, entryPath);
    // The hard-stop check stays in loop step 1.
    assert.match(entry, /^1\. \*\*Presence, hard stop and level\*\*[^\n]*past an open `\/afk` hard stop, merge, start and arm nothing/m, `${entryPath}: hard stop`);
    // A firing still checks its tag and cancels a stale timer before the stop line.
    assert.match(firing, /run `T fired <tag> <kind>`, then the sweep\./, `${root}: the sweep timer firing`);
    assert.match(firing, /It printed `stale-cancel <tag>`\? Cancel the repeating timer whose message has that tag, by its own id\./, `${root}: stale cancel`);
    // The supervisor walkthrough is in neither part of the default read.
    for (const detail of SUPERVISOR_DETAILS) {
      assert.ok(!entry.includes(detail), `${entryPath}: no inline copy of "${detail}"`);
      assert.ok(!firing.includes(detail), `${root} timers.md before the stop line: no copy of "${detail}"`);
    }
    t.diagnostic(`${entryPath}: ${BEFORE_SKILL_BYTES} B before, ${Buffer.byteLength(entry, "utf8")} B after`);
  }
});

test("AC-12181909-1: WHEN the kit is checked in THEN every copy of the coordinate entry carries the same Start step 1", () => {
  const repo = fileURLToPath(new URL("../..", import.meta.url));
  const master = readFileSync(`${repo}/.agents/skills/coordinate/SKILL.md`, "utf8");
  for (const copy of [".claude/skills", "plugin/cli/kit/files/core/.agents/skills", "plugin/cli/kit/files/core/.claude/skills"]) {
    assert.equal(readFileSync(`${repo}/${copy}/coordinate/SKILL.md`, "utf8"), master, `${copy} copy of coordinate/SKILL.md`);
  }
});
