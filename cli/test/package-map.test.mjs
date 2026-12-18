// #2368: docs/package-map.json says which package (core, autopilot or pa) owns every skill, every script under
// .agents/skills/*/scripts/ and every distribution copy (.claude/skills, cli/kit, plugin/). This test is the package
// inventory: a file the map doesn't name fails it, so a new script or copy needs an owner before it merges.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const MAP = "docs/package-map.json";
const SKILLS = ".agents/skills/";
const SCRIPT = /^\.agents\/skills\/([^/]+)\/scripts\/(.+)$/;
const DISTRIBUTED = [".claude/skills/", "cli/kit/", "plugin/"];
const ENTRY = /^plugin\/skills\/([^/]+)\//;

/** Every file in the checkout that git tracks or would track (untracked but not ignored), relative to the repo. */
function repoFiles() {
  const r = spawnSync("git", ["ls-files", "-z", "-co", "--exclude-standard"], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.split("\0").filter(Boolean);
}

/** What is wrong with owner list `owners` at `where`, given the map's packages, as messages. */
function ownerProblems(owners, packages, where) {
  if (!Array.isArray(owners) || owners.length === 0) return [`${where}: owners must be a non-empty list.`];
  return owners.filter((o) => !packages.includes(o)).map((o) => `${where}: \`${o}\` is not a package (${packages.join(", ")}).`);
}

/** The skills' problems: each skill folder has one row, each row a folder, each owner a package. */
function skillProblems(map, packages, folders) {
  const problems = [];
  for (const [skill, owners] of Object.entries(map.skills ?? {})) {
    if (!folders.has(skill)) problems.push(`${MAP} names skill ${skill}, which is not a folder in ${SKILLS}.`);
    problems.push(...ownerProblems(owners, packages, `skill ${skill}`));
  }
  for (const folder of folders) if (!map.skills?.[folder]) problems.push(`${SKILLS}${folder} has no owner in ${MAP}.`);
  return problems;
}

/** The scripts' problems: every script named exactly once, by a real file, by owners its skill has. */
function scriptProblems(map, packages, files) {
  const problems = [];
  const named = new Map();
  for (const [skill, groups] of Object.entries(map.scripts ?? {})) {
    for (const [i, group] of (Array.isArray(groups) ? groups : []).entries()) {
      const where = `scripts.${skill}[${i}]`;
      problems.push(...ownerProblems(group.owners, packages, where));
      for (const owner of group.owners ?? []) {
        if (map.skills?.[skill] && !map.skills[skill].includes(owner)) problems.push(`${where}: \`${owner}\` is not one of skill ${skill}'s owners.`);
      }
      for (const file of group.files ?? []) {
        const path = `${SKILLS}${skill}/scripts/${file}`;
        named.set(path, (named.get(path) ?? 0) + 1);
      }
    }
  }
  const scripts = new Set(files.filter((f) => SCRIPT.test(f)));
  for (const path of scripts) if (!named.has(path)) problems.push(`${path} has no owner in ${MAP}.`);
  for (const [path, count] of named) {
    if (!scripts.has(path)) problems.push(`${MAP} names ${path}, which does not exist.`);
    if (count > 1) problems.push(`${path} is named ${count} times in ${MAP}, and must be named once.`);
  }
  return problems;
}

/** Why a distributed file is not accounted for, or null when the map accounts for it. */
function distributionProblem(map, file, canonical) {
  const { mirrors = [], entries = {}, tooling = {} } = map.distributions ?? {};
  const mirror = mirrors.find((root) => file.startsWith(root));
  if (mirror) {
    const master = SKILLS + file.slice(mirror.length);
    return canonical.has(master) ? null : `${file} is a copy of ${master}, which does not exist.`;
  }
  const entry = ENTRY.exec(file);
  if (entry) return entries[entry[1]] ? null : `${file} is in plugin entry ${entry[1]}, which has no owner in ${MAP}.`;
  if ((tooling.roots ?? []).some((root) => file.startsWith(root))) return null;
  return `${file} is a distributed file that ${MAP} does not account for.`;
}

/** The distributions' problems: each entry and the tooling have package owners, and every distributed file is named. */
function distributionProblems(map, packages, files) {
  const { entries = {}, tooling = {} } = map.distributions ?? {};
  const problems = [];
  for (const [name, owners] of Object.entries(entries)) {
    problems.push(...ownerProblems(owners, packages, `entry ${name}`));
    if (map.skills?.[name] && JSON.stringify(owners) !== JSON.stringify(map.skills[name])) problems.push(`entry ${name}: owners must match skill ${name}'s.`);
  }
  problems.push(...ownerProblems(tooling.owners, packages, "tooling"));
  const canonical = new Set(files.filter((f) => f.startsWith(SKILLS)));
  for (const file of files.filter((f) => DISTRIBUTED.some((root) => f.startsWith(root)))) {
    const problem = distributionProblem(map, file, canonical);
    if (problem) problems.push(problem);
  }
  return problems;
}

/** Everything wrong with `map` for the repo files `files`, as messages; empty when every file has an owner. */
export function inventoryProblems(map, files) {
  const packages = Object.keys(map.packages ?? {});
  const folders = new Set(files.filter((f) => f.startsWith(SKILLS)).map((f) => f.slice(SKILLS.length).split("/")[0]));
  return [...skillProblems(map, packages, folders), ...scriptProblems(map, packages, files), ...distributionProblems(map, packages, files)];
}

const realMap = () => JSON.parse(readFileSync(join(REPO, MAP), "utf8"));

const FAKE_FILES = [".agents/skills/a/SKILL.md", ".agents/skills/a/scripts/one.mjs", ".agents/skills/b/SKILL.md", ".agents/skills/b/scripts/two.mjs",
  ".claude/skills/a/scripts/one.mjs", "plugin/skills/a/SKILL.md", "plugin/cli/package.json", "README.md"];
const fakeMap = () => ({
  packages: { core: "", autopilot: "", pa: "" },
  skills: { a: ["core"], b: ["core", "autopilot"] },
  scripts: { a: [{ owners: ["core"], files: ["one.mjs"] }], b: [{ owners: ["autopilot"], files: ["two.mjs"] }] },
  distributions: { mirrors: [".claude/skills/"], entries: { a: ["core"] }, tooling: { owners: ["core"], roots: ["plugin/cli/"] } },
});

test("AC-2368-1: WHEN the map is read against the repo THEN all skills, skill scripts and distribution copies have an owner", () => {
  const map = realMap();
  const files = repoFiles();
  assert.deepEqual(Object.keys(map.packages).sort(), ["autopilot", "core", "pa"]);
  assert.equal(Object.keys(map.skills).length, 36, "the map names the 36 skills");
  const scripts = files.filter((f) => SCRIPT.test(f));
  assert.ok(scripts.length >= 178, `found ${scripts.length} canonical skill scripts`);
  assert.deepEqual(inventoryProblems(map, files), []);
});

test("AC-2368-1: WHEN the real map assigns the split skills THEN it follows the decision on #2368", () => {
  const map = realMap();
  const ownersOf = (skill, file) => map.scripts[skill].find((g) => g.files.includes(file))?.owners;
  assert.deepEqual(map.skills.ask, ["core", "pa"]);
  assert.deepEqual(map.skills.coordinate, ["core", "autopilot"]);
  assert.deepEqual(map.skills.afk, ["autopilot"]);
  assert.deepEqual(ownersOf("coordinate", "timer.mjs"), ["autopilot"]);
  assert.deepEqual(ownersOf("coordinate", "merge.mjs"), ["core", "autopilot"]);
  assert.deepEqual(ownersOf("coordinate", "gate.mjs"), ["core"]);
  assert.deepEqual(ownersOf("retro", "retro-due.mjs"), ["autopilot"]);
  assert.deepEqual(ownersOf("routing", "pm-roster.mjs"), ["pa"]);
  assert.deepEqual(ownersOf("routing", "roles.mjs"), ["core"]);
});

test("AC-2368-2: WHEN a skill, script or distributed file has no owner THEN the inventory fails and names it", () => {
  assert.deepEqual(inventoryProblems(fakeMap(), FAKE_FILES), [], "the fake map accounts for every fake file");
  const fails = (files, map = fakeMap()) => inventoryProblems(map, files).join("\n");
  assert.match(fails([...FAKE_FILES, ".agents/skills/a/scripts/new.mjs"]), /\.agents\/skills\/a\/scripts\/new\.mjs has no owner/);
  assert.match(fails([...FAKE_FILES, ".agents/skills/a/scripts/lib/deep.mjs"]), /scripts\/lib\/deep\.mjs has no owner/);
  assert.match(fails([...FAKE_FILES, ".agents/skills/c/SKILL.md"]), /\.agents\/skills\/c has no owner/);
  assert.match(fails([...FAKE_FILES, ".claude/skills/a/scripts/stale.mjs"]), /stale\.mjs is a copy of \.agents\/skills\/a\/scripts\/stale\.mjs, which does not exist/);
  assert.match(fails([...FAKE_FILES, "plugin/skills/z/SKILL.md"]), /plugin entry z, which has no owner/);
  assert.match(fails([...FAKE_FILES, "plugin/extra.json"]), /plugin\/extra\.json is a distributed file/);
  assert.match(fails([...FAKE_FILES, "cli/kit/manifest.json"]), /cli\/kit\/manifest\.json is a distributed file/);
});

test("AC-2368-2: WHEN the map names a missing file, a script twice, an unknown package or an owner its skill lacks THEN the inventory fails", () => {
  const fails = (edit) => {
    const map = fakeMap();
    edit(map);
    return inventoryProblems(map, FAKE_FILES).join("\n");
  };
  assert.match(fails((m) => m.scripts.a[0].files.push("gone.mjs")), /names \.agents\/skills\/a\/scripts\/gone\.mjs, which does not exist/);
  assert.match(fails((m) => m.scripts.a.push({ owners: ["core"], files: ["one.mjs"] })), /one\.mjs is named 2 times/);
  assert.match(fails((m) => (m.skills.a = ["apps"])), /skill a: `apps` is not a package/);
  assert.match(fails((m) => (m.scripts.a[0].owners = ["pa"])), /scripts\.a\[0\]: `pa` is not one of skill a's owners/);
  assert.match(fails((m) => (m.skills.ghost = ["core"])), /names skill ghost, which is not a folder/);
  assert.match(fails((m) => (m.distributions.entries.a = ["autopilot"])), /entry a: owners must match skill a's/);
  assert.match(fails((m) => (m.scripts.b[0].owners = [])), /scripts\.b\[0\]: owners must be a non-empty list/);
});
