// #2736 slice 1: the issues, research and retro descriptions every session lists at startup are shorter, and each still
// names its own job. The test installs the checked-in plugin CLI's core kit, so it reads what a person gets on both
// hosts, offline, and compares each installed copy with the canonical file in this repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { description } from "../../scripts/skill-descriptions.mjs";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const REPO = fileURLToPath(new URL("../../", import.meta.url));
const HOSTS = [".agents/skills", ".claude/skills"];
/** The three descriptions' combined UTF-8 bytes on the starting revision (aimain b720cc84): 166 + 145 + 130. */
const BEFORE_BYTES = 441;

// Each skill's distinct job, in the issue's order: feedback into tickets, a costly uncertain decision, a past run or window.
const JOBS = {
  issues: [/feedback/, /a bug/, /into issues/, /tickets/],
  research: [/decision/, /uncertain/, /costly to undo/, /research/],
  retro: [/look back/, /\brun\b/, /time window/, /retro/, /\/back or \/afk/],
};

function install() {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  return dir;
}

/** The skill's description in `root/host`, failing when the skill is missing or its description can't be read. */
function read(root, host, name) {
  const file = `${host}/${name}/SKILL.md`;
  assert.ok(exists(root, file), `${file} exists in ${root}`);
  const value = description(readFileSync(`${root}/${file}`, "utf8"));
  assert.ok(value, `${file} has a one-line description`);
  return value;
}

test("AC-12181906-1: WHEN each host lists these skills THEN their combined UTF-8 description bytes are lower than the same three on the starting revision", () => {
  const dir = install();
  for (const host of HOSTS) {
    const bytes = Object.keys(JOBS).reduce((sum, name) => sum + Buffer.byteLength(read(dir, host, name), "utf8"), 0);
    assert.ok(bytes < BEFORE_BYTES, `${host}: issues, research and retro list ${bytes} B, under ${BEFORE_BYTES} B before #2736`);
  }
});

test("AC-12181906-2: WHEN the three descriptions are read in either copy THEN each still names its distinct job and matches its canonical text", () => {
  const dir = install();
  for (const [name, terms] of Object.entries(JOBS)) {
    const canonical = read(REPO, ".agents/skills", name);
    for (const term of terms) assert.match(canonical, term, `${name} still names ${term}`);
    // Each job term belongs to one skill only, so the three stay distinct triggers.
    for (const [other, otherTerms] of Object.entries(JOBS)) {
      if (other !== name) assert.doesNotMatch(canonical, otherTerms[0], `${name} doesn't claim ${other}'s job`);
    }
    for (const [root, host] of [[REPO, ".claude/skills"], [dir, ".agents/skills"], [dir, ".claude/skills"]]) {
      assert.equal(read(root, host, name), canonical, `${root === REPO ? "repo" : "installed"} ${host}/${name} matches the canonical description`);
    }
  }
});
