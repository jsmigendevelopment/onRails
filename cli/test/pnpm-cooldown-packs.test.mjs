import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { addPack } from "../src/add.mjs";
import { logger, tmp } from "./helpers.mjs";

const packs = ["tanstack-start", "astro", "electron", "monorepo-expo"];
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

function assertPolicy(text, pack) {
  assert.match(text, /^minimumReleaseAge: 10080$/m, pack);
  assert.match(text, /^trustPolicy: no-downgrade$/m, pack);
}

test("AC-938-1: each pnpm pack waits seven days and refuses trust downgrades", () => {
  for (const pack of packs) {
    const workspace = read(`stacks/${pack}/pnpm-workspace.yaml`);
    assertPolicy(workspace, pack);
    assert.doesNotMatch(workspace, /@tanstack\/(?:query-core|react-query)@5\.108\.3/, pack);
  }
});

const DAYS = ["default-days", "semver-major-days", "semver-minor-days", "semver-patch-days"];
const ECOSYSTEM = /^ {4}package-ecosystem:[ \t]*(?:"([^"\n]*)"|'([^'\n]*)'|([^\s#]*))/m;
const COOLDOWN = /^ {4}cooldown:[ \t]*(?:#[^\n]*)?\n((?: {6}\S[^\n]*\n?)+)/m;

/** What is wrong with the cooldown of each npm entry in a Dependabot config, one string per problem. An entry is a
 * `- ` item of `updates:` (its first key is read as if indented to the others), and its ecosystem is the plain or
 * quoted value of `package-ecosystem`. */
function cooldownProblems(config) {
  const problems = [];
  config.split(/^ {2}- /m).slice(1).forEach((update, index) => {
    const entry = `    ${update}`;
    const found = ECOSYSTEM.exec(entry);
    if ((found?.[1] ?? found?.[2] ?? found?.[3]) !== "npm") return;
    const cooldown = COOLDOWN.exec(entry)?.[1] ?? "";
    if (/^ {6}(?:exclude|include):/m.test(cooldown)) problems.push(`npm entry ${index + 1} excludes or includes packages`);
    for (const setting of DAYS) {
      if (!new RegExp(`^ {6}${setting}: 7[ \\t]*(?:#[^\\n]*)?$`, "m").test(cooldown)) problems.push(`npm entry ${index + 1} lacks ${setting}: 7`);
    }
  });
  return problems;
}

test("AC-938-2: every npm Dependabot update waits seven days for all version classes", () => {
  const config = read("stacks/tanstack-start/.github/dependabot.yml");
  assert.match(config, /^ {2}- package-ecosystem: npm\b/m, "the pack has an npm update entry");
  assert.deepEqual(cooldownProblems(config), []);
});

test("AC-938-2 attack: a quoted, reordered or weaker npm entry is not missed", () => {
  const entry = `  - package-ecosystem: npm\n    directory: /\n    cooldown:\n${DAYS.map((day) => `      ${day}: 7\n`).join("")}`;
  const bare = (ecosystem) => `  - package-ecosystem: ${ecosystem}\n    directory: /packages\n`;
  const config = (...entries) => `version: 2\nupdates:\n${entries.join("")}`;
  assert.deepEqual(cooldownProblems(config(entry)), []);
  for (const ecosystem of ['"npm"', "'npm'", "npm # comment"]) {
    assert.equal(cooldownProblems(config(entry, bare(ecosystem))).length, 4, ecosystem);
  }
  assert.equal(cooldownProblems(config(entry, '  - directory: /x\n    package-ecosystem: "npm"\n')).length, 4);
  assert.deepEqual(cooldownProblems(config(entry, bare("github-actions"))), []);
  assert.equal(cooldownProblems(config(entry.replace("semver-patch-days: 7", "semver-patch-days: 1"))).length, 1);
  assert.equal(cooldownProblems(config(entry, "      exclude:\n        - '*'\n")).length, 1);
});

test("AC-938-7: a fresh TanStack app ships the cooldown and the pinned lockfile", () => {
  const app = tmp();
  assert.equal(addPack("tanstack-start", app, { log: logger() }), 0);
  assertPolicy(readFileSync(join(app, "pnpm-workspace.yaml"), "utf8"), "fresh app");
  assert.equal(readFileSync(join(app, "pnpm-lock.yaml"), "utf8"), read("stacks/tanstack-start/pnpm-lock.yaml"));
});

test("AC-938-8: the dependencies skill explains the seven-day wait and the exact-version exception", () => {
  const skill = read(".agents/skills/dependencies/SKILL.md");
  assert.match(skill, /pnpm[^\n]*7 days[^\n]*after publication/i);
  assert.match(skill, /urgent security fix[^\n]*minimumReleaseAgeExclude[^\n]*exact[^\n]*issue link/i);
});
