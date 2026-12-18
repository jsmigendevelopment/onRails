import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

// The checked-in plugin CLI carries the bundled core kit, so this installs what a person gets.
const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const PACKS = ["stack-tanstack-start", "stack-monorepo-expo"];

/** Relative Markdown link targets in a file, resolved against its folder (repo-relative, posix). */
function links(dir, path) {
  const text = readFileSync(`${dir}/${path}`, "utf8");
  return [...text.matchAll(/\]\((?!https?:|#)([^)#\s]+)/g)].map((m) => posix.normalize(posix.join(dirname(path), m[1])));
}

test("AC-2549-1: WHEN an installed kit resolves the technical questionnaire for each supported pack THEN idea reaches the corresponding pack without a standalone stack selector in the inventory", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills", ".claude/skills"]) {
    assert.ok(!exists(dir, `${root}/stack`), `${root}/stack is gone from the inventory`);
    const idea = `${root}/idea/SKILL.md`;
    const reference = `${root}/idea/references/stack.md`;
    assert.ok(links(dir, idea).includes(reference), `${idea} links its tech grill`);
    const targets = links(dir, reference);
    for (const target of targets) assert.ok(exists(dir, target), `${reference} links ${target}, which is installed`);
    for (const pack of PACKS) {
      const skill = `${root}/${pack}/SKILL.md`;
      assert.ok(targets.includes(skill), `${reference} links ${pack}`);
      assert.match(readFileSync(`${dir}/${skill}`, "utf8"), new RegExp(`^name: ${pack}$`, "m"), skill);
    }
  }
});
