// #2738 slice 5: the description checklist (distinct real phrases, the byte limit, the sync check) sits behind
// writing-for-agents' References table, read only when a skill is added, its description changes or its trigger fails.
// Editing the body of any other instruction file keeps the voice, the placement table and the sync steps inline.
// The test installs the checked-in plugin CLI's core kit, so it reads what a person gets in both mirrors, offline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const CHECKLIST = "references/descriptions.md";
const ROOTS = [".agents/skills/writing-for-agents", ".claude/skills/writing-for-agents"];
/** The entry file's UTF-8 bytes before #2738, in both mirrors. */
const BEFORE_BYTES = 5025;

// The acceptance fixture: the ways the skill is used, and which References rows each should load.
const CASES = [
  { name: "a skill is added", says: "a skill is added", loads: [CHECKLIST] },
  { name: "a description changes", says: "its description changes", loads: [CHECKLIST] },
  { name: "a trigger fails", says: "its trigger fails", loads: [CHECKLIST] },
  { name: "editing the body of a non-skill instruction file", says: "body of", loads: [] },
];

/** The References table rows of a skill entry file, as { file, when }. */
function rows(text) {
  const table = text.slice(text.indexOf("## References"));
  return [...table.matchAll(/^\| `([^`]+)` \| ([^|]+) \|$/gm)].map((m) => ({ file: m[1], when: m[2].toLowerCase() }));
}

function install() {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  return dir;
}

test("AC-12181920-1: WHEN a skill is added, its description changes or its trigger fails THEN the installed skill points to the description checklist with distinct real phrases, byte limit and sync check", () => {
  const dir = install();
  for (const root of ROOTS) {
    const entry = readFileSync(`${dir}/${root}/SKILL.md`, "utf8");
    // Every reference the entry names resolves to an installed file: no broken link. (`references/<name>.md` is a pattern.)
    const linked = [...entry.matchAll(/`(references\/[^`<>]+\.md)`/g)].map((m) => m[1]);
    assert.ok(linked.includes(CHECKLIST), `${root} links ${CHECKLIST}`);
    for (const file of linked) assert.ok(exists(dir, `${root}/${file}`), `${root} links ${file}, which is installed`);
    for (const { file } of rows(entry)) assert.ok(exists(dir, `${root}/${file}`), `${root} indexes ${file}, which is installed`);
    for (const c of CASES.filter((c) => c.loads.length)) {
      const fits = rows(entry).filter((row) => row.when.includes(c.says)).map((row) => row.file);
      assert.deepEqual(fits, c.loads, `${root}: ${c.name} loads ${c.loads.join(", ")}`);
    }
    // The trigger sits where descriptions are discussed, before the agent writes one.
    assert.match(entry, /## A description that triggers\n\n[^\n]*Adding a skill, changing its description, or its trigger fails\? Load `references\/descriptions\.md`/);

    // The checklist holds every step, numbered in order, none missing.
    const ref = readFileSync(`${dir}/${root}/${CHECKLIST}`, "utf8");
    const steps = [...ref.matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1]));
    assert.deepEqual(steps, [1, 2, 3, 4, 5, 6], `${root}/${CHECKLIST} numbers six steps in order`);
    assert.match(ref, /Start with "Use when"/);
    assert.match(ref, /in quotes, the words people really say:\*\* `\("debug this", "it's broken"\)`\. One phrase per distinct case\. Three ways to say the same case is one case\./);
    assert.match(ref, /At most 250 bytes, triggers only/);
    assert.match(ref, /`node scripts\/sync-skills\.mjs --check` fails a longer one/);
    assert.match(ref, /Fix the description's words first\. Copying the skill into `AGENTS\.md` is the last resort\./);
    assert.match(ref, /the skill count and table in `README\.md`, the cheat sheet if a person might type it/);
    assert.match(ref, /\*\*Done when\*\* each step holds, `node scripts\/sync-skills\.mjs --check` passes/);
  }
});

test("AC-12181920-2: WHEN the agent handles editing the body of a non-skill instruction file THEN the default read omits the detailed walkthrough and retains the voice, placement guidance and sync requirements", () => {
  const dir = install();
  for (const root of ROOTS) {
    const entry = readFileSync(`${dir}/${root}/SKILL.md`, "utf8");
    const plain = CASES.find((c) => !c.loads.length);
    assert.deepEqual(rows(entry).filter((row) => row.when.includes(plain.says)).map((row) => row.file), [], `${root}: ${plain.name} loads no reference`);

    // The voice stays inline.
    assert.match(entry, /## The voice/);
    assert.match(entry, /\*\*Blunt\.\*\* Say what to do: "Run `check`\."/);
    assert.match(entry, /\*\*Say what to do, not what to avoid\.\*\*/);
    assert.match(entry, /\*\*No private names, secrets or one repo's paths\*\* in a kit skill\./);
    // The placement guidance stays inline.
    assert.match(entry, /## A skill, a reference file, or neither/);
    assert.match(entry, /\| `AGENTS\.md` \| Every session needs it\./);
    assert.match(entry, /\*\*Make a new skill only\*\* when it has its own trigger words/);
    assert.match(entry, /Each fact lives in one place\. Link to it\./);
    // The sync requirements stay inline.
    assert.match(entry, /`\.agents\/skills\/<name>\/` is the master\. `\.claude\/skills\/` is a copy\. Never edit the copy\./);
    assert.match(entry, /run `node scripts\/sync-skills\.mjs`, then `cd cli && npm run bundle && npm test`/);
    assert.match(entry, /Then `node scripts\/sync-skills\.mjs --check` must pass/);
    assert.match(entry, /`npx onrails doctor` checks that they match, and `doctor --fix` copies them/);

    // The checklist's distinctive detail lives only in the reference: no eager copy in the entry.
    assert.doesNotMatch(entry, /One phrase per distinct case|At most 250 bytes|Copying the skill into `AGENTS\.md`|the cheat sheet if a person might type it/, `${root} keeps no eager copy of the checklist`);

    const bytes = Buffer.byteLength(entry, "utf8");
    assert.ok(bytes < BEFORE_BYTES, `${root}/SKILL.md is ${bytes} B, smaller than ${BEFORE_BYTES} B before #2738`);
  }
});
