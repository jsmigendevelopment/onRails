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

test("AC-938-2: every npm Dependabot update waits seven days for all version classes", () => {
  const config = read("stacks/tanstack-start/.github/dependabot.yml");
  const updates = config.split(/^  - /m).slice(1);
  const npm = updates.filter((update) => /^package-ecosystem: npm(?:\s|$)/.test(update));
  assert.ok(npm.length > 0, "the pack has an npm update entry");
  for (const update of npm) {
    const cooldown = /^    cooldown:\s*\n((?:^      \S[^\n]*\n?)+)/m.exec(update)?.[1] ?? "";
    assert.doesNotMatch(cooldown, /^      (?:exclude|include):/m);
    for (const setting of ["default-days", "semver-major-days", "semver-minor-days", "semver-patch-days"]) {
      assert.match(cooldown, new RegExp(`^      ${setting}: 7$`, "m"));
    }
  }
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
