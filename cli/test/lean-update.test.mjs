// #2578: the post-release fleet survey sits behind update's References table, read only on the coordinator's release
// trigger, while a single project's update keeps its stopgap changelog check and the reload line inline. The test
// installs the checked-in plugin CLI's core kit, so it reads what a person gets in both mirrors, offline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const SURVEY = "references/release-versions.md";
/** The entry file's UTF-8 bytes before #2578, in both mirrors. */
const BEFORE_BYTES = 7680;

// The acceptance fixture: the two ways update runs, and which References rows each should load.
const CASES = [
  { name: "a project update", who: "person", event: "update", loads: [] },
  { name: "a coordinator release", who: "coordinator", event: "release", loads: [SURVEY] },
];

/** The References table rows of a skill entry file, as { file, when }. */
function rows(text) {
  const table = text.slice(text.indexOf("## References"));
  return [...table.matchAll(/^\| `([^`]+)` \| ([^|]+) \|$/gm)].map((m) => ({ file: m[1], when: m[2].toLowerCase() }));
}

/** The rows that fit a case: the row names its role and its event. */
const loaded = (entry, { who, event }) => rows(entry).filter((r) => r.when.includes(who) && r.when.includes(event)).map((r) => r.file);

test("AC-2578-1: WHEN a project update and a coordinator release use update THEN only the release path loads the fleet survey while the individual update still reports the stopgaps expected to retire", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills/update", ".claude/skills/update"]) {
    const entry = readFileSync(`${dir}/${root}/SKILL.md`, "utf8");
    for (const { file } of rows(entry)) assert.ok(exists(dir, `${root}/${file}`), `${root} indexes ${file}, which is installed`);
    for (const c of CASES) assert.deepEqual(loaded(entry, c), c.loads, `${root}: ${c.name} loads ${c.loads.join(", ") || "no reference"}`);

    // No eager copy of the survey is left in the entry file; the reference holds it.
    const survey = readFileSync(`${dir}/${root}/${SURVEY}`, "utf8");
    assert.match(survey, /`npx --yes onrails@latest versions --min <new version>`/);
    assert.match(survey, /File nothing per app/);
    assert.doesNotMatch(entry, /versions --min|File nothing per app/, `${root} keeps no eager copy of the survey`);

    // The individual update still reports the stopgaps to expect, leaves retirement to the coordinator, and ends on the reload.
    assert.match(entry, /read the new changelog lines for `Ends stopgap:` and tell the person which rows to expect to retire; never retire one by hand/);
    assert.match(entry, /`stopgap\.mjs check` \(`coordinate`, step 10\)/);
    const last = entry.trimEnd().split("\n").at(-1);
    assert.equal(last, "Claude Code can't reload a running session's plugins itself, so end with this line, word for word: \"Last step: run `/reload-plugins` (Claude Code) or start a new session (Codex).\"");

    const bytes = Buffer.byteLength(entry, "utf8");
    assert.ok(bytes < BEFORE_BYTES, `${root}/SKILL.md is ${bytes} B, smaller than ${BEFORE_BYTES} B before #2578`);
  }
});
