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
