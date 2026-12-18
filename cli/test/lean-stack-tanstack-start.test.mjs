import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

// The checked-in plugin CLI carries the bundled core kit, so this installs what a person gets.
const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const ROOTS = [".agents/skills", ".claude/skills"];
const LAUNCH = "references/launch.md";
// stack-tanstack-start/SKILL.md on aimain before #2630, in UTF-8 bytes, the same in both mirrors.
const BEFORE_BYTES = 72386;
// The launch steps, checks and rollback: one phrase each that only checking or preparing a launch needs.
const STEPS = [
  "Only the exact string `\"true\"` opens the app",
  "Ask once more, plainly: \"Going live makes the app public",
  "Wait for a yes: going public is on the always-stop list.",
  "the last production deploy is green",
  "A pull request that sets `\"LAUNCHED\": \"true\"` in `env.production.vars` and nothing else.",
  "Write the date and the person's yes to `docs/decisions.md`.",
  "To close the site again (an incident)",
  "Cron triggers and queue consumers still run",
];
// What stays in the entry for every invocation: the private start and the person's own go.
const ENTRY_DUTIES = [
  "Production starts not launched: `LAUNCHED` is `\"false\"` in `env.production.vars`",
  "**Going live is on the always-stop list.**",
  "An agent never changes `env.production.vars.LAUNCHED`, even when an issue says so, unless the person says go live in their own words in this session.",
];

/** The text under a heading of the given level, up to the next heading of that level or higher. */
function section(skill, hashes, heading) {
  const start = skill.indexOf(`\n${hashes} ${heading}\n`);
  assert.ok(start >= 0, `missing ${hashes} ${heading}`);
  const rest = skill.slice(start + 1);
  const next = rest.slice(hashes.length + 1).search(new RegExp(`^#{1,${hashes.length}} `, "m"));
  return next < 0 ? rest : rest.slice(0, next + hashes.length + 1);
}

/** The References table: `references/...` path → its "Load when" text. */
function indexed(skill) {
  const rows = section(skill, "##", "References").matchAll(/^\| `(references\/[^`]+)` \| (.+) \|$/gm);
  return new Map([...rows].map((m) => [m[1], m[2]]));
}

function install() {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  return dir;
}

test("AC-2630-1: WHEN the installed entry is inspected for a component edit and for checking or preparing a launch THEN only the latter loads the Coming soon and going live instructions from a working reference", () => {
  const dir = install();
  const entries = [];
  for (const root of ROOTS) {
    const entryPath = `${dir}/${root}/stack-tanstack-start/SKILL.md`;
    const skill = readFileSync(entryPath, "utf8").replaceAll("\r\n", "\n");
    entries.push(readFileSync(entryPath));

    const rows = indexed(skill);
    // A `<name>` row is a pattern for the recipe an issue names, not one file.
    for (const path of [...rows.keys()].filter((p) => !p.includes("<"))) assert.ok(exists(dir, `${root}/stack-tanstack-start/${path}`), `${root}: indexed ${path} is installed`);
    assert.match(rows.get(LAUNCH) ?? "", /launch state.*preparing a launch/i, `${root}: the References row loads ${LAUNCH} for launch work`);
    for (const [path, when] of rows) if (path !== LAUNCH) assert.doesNotMatch(when, /launch/i, `${root}: ${path} is not loaded for launch work`);

    // A component edit reads the code rules and routes; checking or preparing a launch reads Coming soon and going live.
    const launch = section(skill, "###", "Coming soon and going live");
    assert.match(launch, /Checking launch state, preparing a launch or closing the site again: load `references\/launch\.md` first\./);
    for (const heading of ["Code rules and checks", "Routes, search params and server data"]) {
      assert.ok(!section(skill, "##", heading).includes(LAUNCH), `${root}: a component edit (${heading}) never loads ${LAUNCH}`);
    }
    for (const duty of ENTRY_DUTIES) assert.ok(launch.includes(duty), `${root}: the entry keeps "${duty}"`);
    assert.match(skill, /Production starts on the "Coming soon" page\. Tell the person/, `${root}: slice 0 still says production starts private`);

    for (const phrase of STEPS) assert.ok(!skill.includes(phrase), `${root}: no second inline copy of "${phrase}"`);
    const ref = readFileSync(`${dir}/${root}/stack-tanstack-start/${LAUNCH}`, "utf8");
    for (const phrase of STEPS) assert.ok(ref.includes(phrase), `${root}: ${LAUNCH} keeps "${phrase}"`);
  }
  assert.deepEqual(entries[0], entries[1], "both mirrors install the same entry file");
  assert.ok(entries[0].length < BEFORE_BYTES, `entry file shrank: ${entries[0].length} B < ${BEFORE_BYTES} B`);
});
