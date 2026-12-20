// #2673: back keeps step 0's presence check, who-to-tell rule and local return inline, and loads the Google Sheets
// steps (Presence tab and worklog sheet) from references/sheets.md.
// #2684: back runs the version probe on every return, and loads the update routing (the plan run and its pr, wait,
// suggest and none branches) from references/update.md only when a newer release shows or an update is already open.
// The tests install the kit a person gets and resolve each path through the entry file's References table, in both
// installed mirrors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const MIRRORS = [".agents/skills", ".claude/skills"];
// The entry file's UTF-8 bytes on aimain before #2673 (581c03f4) and before #2684 (f32aa995), the same on both mirrors.
const BYTES_BEFORE = 19699;

// #2673's acceptance fixture: what each return resolves to.
const SHEET_FIXTURE = [
  { case: "local return without Sheets", on: false, loads: [] },
  { case: "configured board with a Sheets connector", on: true, loads: ["references/sheets.md"] },
];

// The complete spreadsheet procedure, in its order.
const SHEET_ONLY = [
  "read the Presence tab and note whether it's a stale away",
  "\"The Presence tab\" in `../../coordinate/board.md`",
  "write the Presence tab, so it says `here` everywhere",
  "A stale tab counts as `staleAway` true",
  "`node .agents/skills/afk/scripts/worklog.mjs pending`",
  "(time, project, event, machine, branch, note)",
  "`node .agents/skills/afk/scripts/worklog.mjs pending --mark`",
  "their local log disappears with the container",
];

// What every return keeps inline: the trigger, the presence check, who to tell and the local steps.
const SHEET_INLINE = [
  "0. **Mark yourself here.** A `[board] sheet` or `[worklog] sheet` in the profile, and the Google Sheets connector? Load `references/sheets.md` now.",
  "Run `node .agents/skills/afk/scripts/worklog.mjs presence back`. It prints JSON.",
  "`staleAway` true? Say in the report: *\"An /afk from <since> was never ended, so the loop treated you as unknown.\"*",
  "**Only if `justReturned` is true**",
  "Then run `worklog.mjs presence announced`. A `/back` without an `/afk` before it tells nobody.",
  "To answer \"how many hours did I work\", run `worklog.mjs report`",
];

// #2684's acceptance fixture: what each installation state resolves to.
const UPDATE_FIXTURE = [
  { case: "up-to-date installation", on: false, loads: [] },
  { case: "newer version or an existing update", on: true, loads: ["references/update.md"] },
];

// The complete update routing, in its order.
const UPDATE_ONLY = [
  "--paginate --slurp > <cache>/<project>-update-prs.json",
  "latest.mjs plan --prs <cache>/<project>-update-prs.json --issues <cache>/<project>-update-issues.json`",
  "`plan` exits 2 when a list can't be read: open nothing.",
  "- `pr`: **on Full,** file the issue \"Update onRails to <version>\"",
  "branch `feat/<n>-update-onrails`",
  "- `wait`: open no update.",
  "- `suggest`: only the line. A major version (`fyi` is true) also goes out as an ℹ️ FYI",
  "`[updates] on_full = \"suggest\"`",
  "- `none`: nothing is behind.",
];

// What every return keeps inline: the unconditional probe, its place in the report, the trigger and the quiet outcomes.
const UPDATE_INLINE = [
  "run `node .agents/skills/update/scripts/latest.mjs line --report-unavailable` on every `/back`.",
  "Put that line second in the report, right after the last-merge line (step 5), as it is.",
  "Load `references/update.md` now and follow it",
  "A quiet line means nothing is behind (`none`).",
  "is `unavailable`: it stays in the report as it is.",
  "**Preflight first:**",
  "**the orphan sweep:**",
  "**the launch ledger**",
  "**the loop check:**",
];

/** The References table rows of an entry file, as [path, load when]. */
function references(entry) {
  const table = entry.slice(entry.indexOf("\n## References"));
  return [...table.matchAll(/^\| `([^`]+)` \| ([^|]+) \|$/gm)].map((m) => [m[1], m[2].trim()]);
}

/** The instructions a return resolves to: the entry file plus each indexed file whose row `fits`, when `on`. */
function resolve(dir, root, on, fits) {
  const entry = readFileSync(`${dir}/${root}/back/SKILL.md`, "utf8");
  const loads = on ? references(entry).filter(([, when]) => fits(when)).map(([path]) => path) : [];
  for (const path of loads) assert.ok(exists(dir, `${root}/back/${path}`), `${root}/back indexes ${path}, which is installed`);
  const text = [entry, ...loads.map((path) => readFileSync(`${dir}/${root}/back/${path}`, "utf8"))].join("\n");
  return { entry, loads, text };
}

/** Checks one fixture: the loads, the inline lines, no inline copy of the moved lines, and the moved lines in order. */
function checkPaths(root, dir, fixture, fits, inline, moved) {
  for (const c of fixture) {
    const { entry, loads, text } = resolve(dir, root, c.on, fits);
    assert.deepEqual(loads, c.loads, `${root} · ${c.case}: the indexed files it loads`);
    for (const line of inline) assert.ok(entry.includes(line), `${root} · ${c.case}: the entry keeps ${line}`);
    // A second inline copy left in the entry file would reach the other path too.
    for (const line of moved) assert.ok(!entry.includes(line), `${root}: ${line} is not in the entry file`);
    if (!c.on) continue;
    let at = -1;
    for (const line of moved) {
      const next = text.indexOf(line, at + 1);
      assert.ok(next > at, `${root} · ${c.case}: ${line} is there, in order`);
      at = next;
    }
  }
}

function installed() {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  return dir;
}

/** The `../` paths a reference names, each resolved from the reference's own folder. */
function relativeTargets(file) {
  return [...readFileSync(file, "utf8").matchAll(/`(\.\.\/[^`\s]+)`/g)].map((m) => join(dirname(file), m[1]));
}

function assertSmaller(dir, root) {
  const after = Buffer.byteLength(readFileSync(`${dir}/${root}/back/SKILL.md`, "utf8"), "utf8");
  assert.ok(after < BYTES_BEFORE, `${root}/back/SKILL.md is smaller: ${BYTES_BEFORE} bytes before, ${after} after`);
}

test("AC-2673-1: WHEN the installed back instructions are followed for a local return without Sheets and for a configured board with a Sheets connector THEN only the latter path loads the full reference and both paths retain their required steps", () => {
  const dir = installed();
  for (const root of MIRRORS) {
    checkPaths(root, dir, SHEET_FIXTURE, (when) => when.startsWith("Sheet return"), SHEET_INLINE, SHEET_ONLY);
    const entry = readFileSync(`${dir}/${root}/back/SKILL.md`, "utf8");
    const steps = entry.slice(0, entry.indexOf("\n## References"));
    assert.doesNotMatch(steps, /Presence tab|pending --mark/, `${root}: no sheet step is left in the entry's steps`);
    const reference = `${dir}/${root}/back/references/sheets.md`;
    const targets = relativeTargets(reference);
    assert.ok(targets.length > 0, `${root}: the reference links back to the board`);
    for (const target of targets) assert.ok(existsSync(target), `${root}: ${target} resolves from the reference`);
    assert.ok(exists(dir, ".agents/skills/afk/scripts/worklog.mjs"), "the worklog script the reference runs is installed");
    assertSmaller(dir, root);
  }
});

test("AC-2684-1: WHEN the installed back instructions are followed for an up-to-date installation and for a newer version or an existing update THEN only the latter path loads the full reference and both paths retain their required steps", () => {
  const dir = installed();
  for (const root of MIRRORS) {
    checkPaths(root, dir, UPDATE_FIXTURE, (when) => /names a newer release/.test(when), UPDATE_INLINE, UPDATE_ONLY);
    const entry = readFileSync(`${dir}/${root}/back/SKILL.md`, "utf8");
    assert.match(entry, /\*\*The line names a newer release\*\*[^\n]*\*\*or an update is already open\*\*[^\n]*`references\/update\.md`/, `${root}: the trigger names the file`);
    const rows = references(entry).filter(([path]) => path === "references/update.md");
    assert.equal(rows.length, 1, `${root}: update.md is indexed once`);
    assertSmaller(dir, root);
  }
});

// #2741 (slice 1): step 3 runs the orphan sweep and the launch ledger on every return, and loads what each sweep result
// means (an overdue handoff, a stale claim, an unknown claim) from references/orphans.md only when the sweep prints one.
const ORPHANS_BYTES_BEFORE = 18896; // the entry file on aimain before #2741 (d595d40c), the same on both mirrors
const ORPHANS_REF = "references/orphans.md";
const ORPHANS_FIXTURE = [
  { case: "routine return, the sweep prints nothing", on: false, loads: [] },
  { case: "the sweep reports an overdue handoff, a stale claim or an unknown branch", on: true, loads: [ORPHANS_REF] },
];

// The result walkthrough, in its order: who counts, what an overdue handoff is, a stale claim, an unknown one.
const ORPHANS_ONLY = [
  "It counts issues and comments from the owner or an approved account only.",
  "a trusted handoff record (a `Handoff ·` comment, labelled `handoff` or not, an issue labelled `handoff` or whose body starts with `Handoff ·`, or a `Claimed by` comment)",
  "with no `Got it ·` receipt once past its \"check by\" time (2 hours after the record when it names none).",
  "a claim over 2 hours old with no new commits and no open pull request.",
  "Say so, and never call it stale",
  "even if nothing else mentions it.",
];

// What every return keeps inline: the unconditional sweep on both saved lists, the trigger, the receipt check and the
// ledger.
const ORPHANS_INLINE = [
  "**the orphan sweep:** every open `needs-human` item.",
  "run `node .agents/skills/coordinate/scripts/orphans.mjs --github <C>/issues.json --github <C>/prs.json`.",
  "**It prints an overdue handoff, a stale claim or an `unknown` claim?** Load `references/orphans.md` now",
  "A record past its \"check by\" time with no result: pipe its cached issue JSON with nested comments to `node .agents/skills/ask/scripts/trust.mjs - --owner <owner> --json`",
  "**the launch ledger** (#1437): right after the orphan sweep",
];

// The named details a special-case return must reach: both saved lists, the missing receipt, stale versus unknown.
const ORPHANS_DETAILS = [
  "`<C>/issues.json`",
  "`<C>/prs.json`",
  "finds no verified `Got it ·` receipt",
  "stale means the branch is there and quiet, `unknown` means nobody can tell.",
];

const sweepRow = (when) => when.startsWith("Step 3's orphan sweep prints");

test("AC-12182006-1: WHEN a worker reads back without the special task THEN its initial SKILL.md uses fewer bytes and omits the full walkthrough", () => {
  const dir = installed();
  for (const root of MIRRORS) {
    const { entry, loads } = resolve(dir, root, false, sweepRow);
    assert.deepEqual(loads, [], `${root}: a routine return loads no orphan reference`);
    const after = Buffer.byteLength(entry, "utf8");
    assert.ok(after < ORPHANS_BYTES_BEFORE, `${root}/back/SKILL.md is smaller: ${ORPHANS_BYTES_BEFORE} bytes before, ${after} after`);
    for (const line of ORPHANS_INLINE) assert.ok(entry.includes(line), `${root}: the entry keeps ${line}`);
    // A move that left a copy inline would still cost every return its bytes.
    for (const line of ORPHANS_ONLY) assert.ok(!entry.includes(line), `${root}: ${line} is not in the entry file`);
  }
});

test("AC-12182006-2: WHEN the scan reports an overdue handoff, a stale claim or an unknown branch THEN the entry point routes to readable instructions preserving both saved lists, missing receipt handling and the distinction between stale and unknown", () => {
  const dir = installed();
  for (const root of MIRRORS) {
    checkPaths(root, dir, ORPHANS_FIXTURE, sweepRow, ORPHANS_INLINE, ORPHANS_ONLY);
    const entry = readFileSync(`${dir}/${root}/back/SKILL.md`, "utf8");
    assert.equal(references(entry).filter(([path]) => path === ORPHANS_REF).length, 1, `${root}: orphans.md is indexed once`);
    const { text } = resolve(dir, root, true, sweepRow);
    for (const line of ORPHANS_DETAILS) assert.ok(text.includes(line), `${root}: a special-case return reaches ${line}`);
    const targets = relativeTargets(`${dir}/${root}/back/${ORPHANS_REF}`);
    assert.ok(targets.length > 0, `${root}: the reference links the handoff rules`);
    for (const target of targets) assert.ok(existsSync(target), `${root}: ${target} resolves from the reference`);
  }
});

// #2739 slice 1: step 5 keeps the short report inline and loads the long layout from references/report.md.
// The entry file's UTF-8 bytes on aimain before #2739 slice 1 (b720cc84), the same on both mirrors.
const REPORT_BYTES_BEFORE = 19398;

// What every return keeps in step 5: the trigger, the first-line merge age, the data it gathers, blockers and FYIs.
const REPORT_INLINE = [
  "After a short break, 3 lines: the since-merge line, blockers and FYIs, the next action (step 7).",
  "Load `references/report.md` for the long layout. Every return runs these:",
  "Print its one line as the first line of the report",
  "`node .agents/skills/back/scripts/research-count.mjs --github <C>/issues.json --github <C>/closed.json --github <C>/prs-all.json`",
  "- **Waiting on you,** most important first: 🛑 blockers, then ⏳ decisions",
  "`node .claude/hooks/notify.mjs --clear`",
  "- **FYI:** ready to try, rate limits, and stale research dossiers",
  "`node .agents/skills/coordinate/scripts/ledger.mjs list --project <project>`",
  "`node .agents/skills/ask/scripts/machine.mjs report`",
  "`node .agents/skills/retro/scripts/retro-due.mjs age`",
  "`node .agents/skills/retro/scripts/retro-actions.mjs due`",
];

// The long-return layout, in its order. Only the reference holds it.
const REPORT_ONLY = [
  "At most 10 lines.",
  "Each section is a count plus the top three items, with links to the rest",
  "**To try:** the \"To try\" list in `docs/state.md`, newest first",
  "*checked and passed*, *checked and failed*, and *not checked yet*",
  "`node .agents/skills/coordinate/scripts/insights-runs.mjs --pr <n> --brief`",
  "**Failed or parked,** and why.",
  "**Anyone else** who touched the repo",
];

/** The files a return loads at step 5: none for a short break, the report reference for a night away. */
function reportLoads(entry, long) {
  return long ? references(entry).filter(([, when]) => when.startsWith("Long return")).map(([path]) => path) : [];
}

test("AC-12181921-1: WHEN the owner returns after a night away THEN the installed skill points to the extended report layout, counts, top three items and links to the rest", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of MIRRORS) {
    const entry = readFileSync(`${dir}/${root}/back/SKILL.md`, "utf8");
    const loads = reportLoads(entry, true);
    assert.deepEqual(loads, ["references/report.md"], `${root}: a night away loads the report reference`);
    const step5 = entry.slice(entry.indexOf("\n5. **Report"), entry.indexOf("\n6. **"));
    assert.ok(step5.includes("`references/report.md`"), `${root}: step 5 names the reference where it is used`);
    for (const path of loads) assert.ok(exists(dir, `${root}/back/${path}`), `${root}/back/${path} is installed, not a broken link`);
    const text = readFileSync(`${dir}/${root}/back/references/report.md`, "utf8");
    let at = -1;
    for (const line of REPORT_ONLY) {
      const next = text.indexOf(line, at + 1);
      assert.ok(next > at, `${root}: the reference has ${line}, in order`);
      at = next;
    }
    assert.ok(exists(dir, ".agents/skills/coordinate/scripts/insights-runs.mjs"), "the script the reference runs is installed");
  }
});

test("AC-12181921-2: WHEN the agent handles a three-line report after a short break THEN the default read omits the detailed walkthrough and retains the first-line merge age, required data gathering, FYIs, blockers and next action", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of MIRRORS) {
    const entry = readFileSync(`${dir}/${root}/back/SKILL.md`, "utf8");
    assert.deepEqual(reportLoads(entry, false), [], `${root}: a short break loads nothing`);
    const step5 = entry.slice(entry.indexOf("\n5. **Report"), entry.indexOf("\n6. **"));
    for (const line of REPORT_INLINE) assert.ok(step5.includes(line), `${root}: step 5 keeps ${line}`);
    assert.ok(step5.indexOf("since-merge.mjs") < step5.indexOf("research-count.mjs"), `${root}: the merge age stays first`);
    assert.match(entry, /\n7\. \*\*Triage\.\*\*/, `${root}: the next action stays in step 7`);
    // A distinctive detail of the long layout reaches only the night-away read.
    for (const line of REPORT_ONLY) assert.ok(!entry.includes(line), `${root}: ${line} is not in the entry file`);
    const after = Buffer.byteLength(entry, "utf8");
    assert.ok(after < REPORT_BYTES_BEFORE, `${root}/back/SKILL.md is smaller: ${REPORT_BYTES_BEFORE} bytes before, ${after} after`);
  }
});

// #2583: step 8 stays the entry point, and loads how to sort and file feedback (a problem becomes an issue, an idea a
// features.md row) from references/feedback.md only when the person reports a problem or an idea.
// The entry file's UTF-8 bytes on aimain before #2583 (0ba577c5), the same on both mirrors: 18289. After: 18228.
const FEEDBACK_BYTES_BEFORE = 18289;
const FEEDBACK_REF = "references/feedback.md";
const FEEDBACK_FIXTURE = [
  { case: "routine return, no feedback", on: false, loads: [] },
  { case: "return with feedback: a problem or an idea", on: true, loads: [FEEDBACK_REF] },
];

// The complete issue versus idea procedure, in its order. Only the reference holds it.
const FEEDBACK_ONLY = [
  "Something wrong or slow in what's built: open `issues` and write one issue for it",
  "the loop builds the fix in the current pass (labelled `gate` while a gate runs).",
  "Something missing is a new idea: add a row to `docs/features.md`, and the next re-plan places it.",
];

// What every return keeps inline: step 8 as the entry point and its trigger, the no-inline-fix rule, the "To try"
// cleanup, and the unconditional state report and resume steps.
const FEEDBACK_INLINE = [
  "8. **Feedback becomes issues or ideas.** The person reports a problem or an idea as they try things? Load `references/feedback.md` now",
  "Never fix it inline: the loop builds the fix (rule 17).",
  "Take a line off \"To try\" once they've tried it.",
  "9. **Before the session ends,**",
  "update `docs/state.md`. Overwrite it, keep it under 30 lines",
  "10. **On Full, start the loop again.**",
];

const feedbackRow = (when) => when.startsWith("Feedback only");

test("AC-2583-1: WHEN a routine return and a return with feedback reach step 8 THEN only the feedback path resolves the complete issue versus idea procedure", () => {
  const dir = installed();
  for (const root of MIRRORS) {
    checkPaths(root, dir, FEEDBACK_FIXTURE, feedbackRow, FEEDBACK_INLINE, FEEDBACK_ONLY);
    const entry = readFileSync(`${dir}/${root}/back/SKILL.md`, "utf8");
    assert.equal(references(entry).filter(([path]) => path === FEEDBACK_REF).length, 1, `${root}: feedback.md is indexed once`);
    // The state report and resume steps load nothing: no References row names step 9 or 10.
    for (const [, when] of references(entry)) assert.doesNotMatch(when, /step (9|10)\b/, `${root}: steps 9 and 10 stay unconditional`);
    // build's show-it step links feedback to `back`, step 8: that step is still step 8 and still about feedback.
    const showIt = readFileSync(`${dir}/${root}/build/references/show-it.md`, "utf8");
    assert.match(showIt, /An answer is feedback \(`back`, step 8\)/, `${root}: build still links to back step 8`);
    assert.match(entry, /\n8\. \*\*Feedback becomes issues or ideas\.\*\*/, `${root}: step 8 is still the feedback step`);
    const targets = relativeTargets(`${dir}/${root}/back/${FEEDBACK_REF}`);
    assert.ok(targets.length > 0, `${root}: the reference links the issues skill`);
    for (const target of targets) assert.ok(existsSync(target), `${root}: ${target} resolves from the reference`);
    const after = Buffer.byteLength(entry, "utf8");
    assert.ok(after < FEEDBACK_BYTES_BEFORE, `${root}/back/SKILL.md is smaller: ${FEEDBACK_BYTES_BEFORE} bytes before, ${after} after`);
  }
});
