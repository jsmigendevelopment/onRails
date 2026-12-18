// #2673: back keeps step 0's presence check, who-to-tell rule and local return inline, and loads the Google Sheets
// steps (Presence tab and worklog sheet) from references/sheets.md. The test installs the kit a person gets and
// resolves each return through the entry file's References table, in both installed mirrors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const MIRRORS = [".agents/skills", ".claude/skills"];
// The entry file's UTF-8 bytes on aimain before #2673 (581c03f4), the same on both mirrors.
const BYTES_BEFORE = 19699;

// The acceptance fixture: what each return resolves to.
const FIXTURE = [
  { case: "local return without Sheets", sheet: false, loads: [] },
  { case: "configured board with a Sheets connector", sheet: true, loads: ["references/sheets.md"] },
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
const INLINE = [
  "0. **Mark yourself here.** A `[board] sheet` or `[worklog] sheet` in the profile, and the Google Sheets connector? Load `references/sheets.md` now.",
  "Run `node .agents/skills/afk/scripts/worklog.mjs presence back`. It prints JSON.",
  "`staleAway` true? Say in the report: *\"An /afk from <since> was never ended, so the loop treated you as unknown.\"*",
  "**Only if `justReturned` is true**",
  "Then run `worklog.mjs presence announced`. A `/back` without an `/afk` before it tells nobody.",
  "To answer \"how many hours did I work\", run `worklog.mjs report`",
];

/** The References table rows of an entry file, as [path, load when]. */
function references(entry) {
  const table = entry.slice(entry.indexOf("\n## References"));
  return [...table.matchAll(/^\| `([^`]+)` \| ([^|]+) \|$/gm)].map((m) => [m[1], m[2].trim()]);
}

/** The instructions a return resolves to: the entry file plus each indexed file a sheet return loads. */
function resolve(dir, root, sheet) {
  const entry = readFileSync(`${dir}/${root}/back/SKILL.md`, "utf8");
  const loads = sheet ? references(entry).filter(([, when]) => when.startsWith("Sheet return")).map(([path]) => path) : [];
  for (const path of loads) assert.ok(exists(dir, `${root}/back/${path}`), `${root}/back indexes ${path}, which is installed`);
  const text = [entry, ...loads.map((path) => readFileSync(`${dir}/${root}/back/${path}`, "utf8"))].join("\n");
  return { entry, loads, text };
}

/** The `../` paths a reference names, each resolved from the reference's own folder. */
function relativeTargets(file) {
  return [...readFileSync(file, "utf8").matchAll(/`(\.\.\/[^`\s]+)`/g)].map((m) => join(dirname(file), m[1]));
}

test("AC-2673-1: WHEN the installed back instructions are followed for a local return without Sheets and for a configured board with a Sheets connector THEN only the latter path loads the full reference and both paths retain their required steps", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of MIRRORS) {
    for (const c of FIXTURE) {
      const { entry, loads, text } = resolve(dir, root, c.sheet);
      assert.deepEqual(loads, c.loads, `${root} · ${c.case}: the indexed files it loads`);
      for (const line of INLINE) assert.ok(entry.includes(line), `${root} · ${c.case}: the entry keeps ${line}`);
      // A second inline copy left in the entry file would reach the local return too.
      for (const line of SHEET_ONLY) assert.ok(!entry.includes(line), `${root}: ${line} is not in the entry file`);
      const steps = entry.slice(0, entry.indexOf("\n## References"));
      assert.doesNotMatch(steps, /Presence tab|pending --mark/, `${root}: no sheet step is left in the entry's steps`);
      if (!c.sheet) continue;
      let at = -1;
      for (const line of SHEET_ONLY) {
        const next = text.indexOf(line, at + 1);
        assert.ok(next > at, `${root} · ${c.case}: ${line} is there, in order`);
        at = next;
      }
    }
    const reference = `${dir}/${root}/back/references/sheets.md`;
    const targets = relativeTargets(reference);
    assert.ok(targets.length > 0, `${root}: the reference links back to the board`);
    for (const target of targets) assert.ok(existsSync(target),`${root}: ${target} resolves from the reference`);
    assert.ok(exists(dir, ".agents/skills/afk/scripts/worklog.mjs"), "the worklog script the reference runs is installed");
    const entry = readFileSync(`${dir}/${root}/back/SKILL.md`, "utf8");
    const after = Buffer.byteLength(entry, "utf8");
    assert.ok(after < BYTES_BEFORE, `${root}/back/SKILL.md is smaller: ${BYTES_BEFORE} bytes before, ${after} after`);
  }
});
