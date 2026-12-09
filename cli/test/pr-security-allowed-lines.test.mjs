// #1666 (left over from #1449): pr-security's step 11 answers for every line the exfil check allowed, in each family.
// The skill is text the agents read, so these tests read the text. The family names come from exfil.mjs's source,
// read as text and never imported, so a new family can't be left out of the step.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (p) => readFileSync(`${ROOT}${p}`, "utf8");
const SKILL = ".agents/skills/pr-security/SKILL.md";
const EXFIL = ".agents/skills/coordinate/scripts/exfil.mjs";

/** Step 11 of the skill: from its number to the next step or heading. */
function stepEleven(text) {
  const match = /^11\. [\s\S]*?(?=^\d+\. |^## )/m.exec(text);
  assert.ok(match, "step 11 exists");
  return match[0];
}

/** The families exfil.mjs allows, from its `Allows:` pattern and the list issueAllows reads; the two must agree. */
function families(source) {
  const pattern = /\^Allows: \(([a-z|]+)\)/.exec(source)?.[1].split("|") ?? [];
  const list = [.../\[((?:"[a-z]+",? ?)+)\]\.map\(\(family\)/.exec(source)?.[1].matchAll(/"([a-z]+)"/g) ?? []].map((m) => m[1]);
  assert.ok(pattern.length && list.length, "exfil.mjs's family names can be read");
  assert.deepEqual([...pattern].sort(), [...list].sort(), "the Allows: pattern and issueAllows name the same families");
  return pattern;
}

/** The families step 11 has no answer bullet for: a list item whose bold label starts with the family's name. */
const unnamed = (step, source) => families(source).filter((family) => !step.includes(`- **\`${family}\``));

const step = stepEleven(read(SKILL));
const BULLETS = {
  secret: /\*\*`secret`:\*\* where the value goes, and whether the issue needs that\./,
  host: /\*\*`host`:\*\* what is sent to that host, and whether the issue needs that host\./,
  encoded: /\*\*`encoded`:\*\* what the payload decodes to\./,
  // `ci` shares its clause with "without", so the #141 scan doesn't read the family name as a CI instruction.
  ci: /\*\*`ci` without running it:\*\* what the changed Actions file, hook or agent-settings file now runs\./,
};

test("AC-1666-1: WHEN step 11 of pr-security/SKILL.md is read THEN it covers an allowed line of each family: secret, host, encoded and ci", () => {
  assert.match(step, /\*\*Allowed lines\*\*/, "the step is called Allowed lines");
  assert.match(step, /`allowed <where> <family> by issue #<n>`/, "it names the line pr-rules.mjs prints for any family");
  assert.deepEqual(unnamed(step, read(EXFIL)), [], "every family exfil.mjs allows has its bullet");
  for (const family of ["secret", "host", "encoded", "ci"]) assert.ok(step.includes(`- **\`${family}\``), family);
});

test("AC-1666-2: WHEN step 11 is read THEN it says, for each family, what the reviewer states about the line", () => {
  assert.match(step, /Read the code at each one and answer for it/, "the reviewer reads the code and answers");
  for (const [family, bullet] of Object.entries(BULLETS)) assert.match(step, bullet, family);
});

test("AC-1666-3: WHEN step 11 is read THEN it says the verdict lists each allowed line with its answer", () => {
  assert.match(step, /The verdict lists each allowed line with its answer\./);
});

test("AC-1666-4: WHEN exfil.mjs has a family that step 11 doesn't name THEN the text test fails and names the family", () => {
  const source = read(EXFIL);
  const fake = source
    .replace(/(\^Allows: \()([a-z|]+)\)/, "$1$2|smuggle)")
    .replace(/(\[(?:"[a-z]+",? ?)+)\](\.map\(\(family\))/, '$1, "smuggle"]$2');
  assert.notEqual(fake, source, "the copy has the fake family");
  assert.ok(families(fake).includes("smuggle"), "the copy's family list has it");
  assert.deepEqual(unnamed(step, fake), ["smuggle"]);
  assert.throws(() => assert.deepEqual(unnamed(step, fake), [], "every family exfil.mjs allows has its bullet"), /smuggle/);
  const halfway = source.replace(/(\^Allows: \()([a-z|]+)\)/, "$1$2|smuggle)");
  assert.throws(() => families(halfway), /name the same families/, "a family added to only one list fails too");
});

test("AC-1666-5: WHEN the skills are synced THEN the copies match", () => {
  const sync = spawnSync(process.execPath, ["scripts/sync-skills.mjs", "--check"], { cwd: ROOT, encoding: "utf8", env: safeEnv() });
  assert.equal(sync.status, 0, sync.stdout + sync.stderr);
  const master = read(SKILL);
  for (const copy of [
    ".claude/skills/pr-security/SKILL.md",
    "plugin/cli/kit/files/core/.agents/skills/pr-security/SKILL.md",
    "plugin/cli/kit/files/core/.claude/skills/pr-security/SKILL.md",
  ]) assert.equal(read(copy), master, copy);
});
