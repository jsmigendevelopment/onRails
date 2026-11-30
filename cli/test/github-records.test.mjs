import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { fakeGh, put, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { JOB, ME, ME_ID, OLD, records, run, setup } from "./insights-land-fakes.mjs";
import { toLine } from "../src/insights-record.mjs";

const script = (path) => fileURLToPath(new URL(`../../.agents/skills/${path}`, import.meta.url));
const SHA = "c".repeat(40);
const REPO = "acme/app";
const API = `repos/${REPO}`;
const USER = { login: "owner", id: 1, type: "User" };
const EDITED = { created_at: "2026-11-27T10:00:00Z", updated_at: "2026-11-27T11:00:00Z" };
const OUTSIDE = { login: "outside-writer", type: "User" };

function gate(name, args, api, stack) {
  const cwd = tmp();
  const created = spawnSync("git", ["init", "-q"], { cwd, encoding: "utf8", env: safeEnv() });
  assert.equal(created.status, 0, created.stderr);
  if (stack) put(cwd, "docs/stack.md", stack);
  const gh = fakeGh(tmp(), {
    [API]: { owner: USER },
    [`${API}/collaborators/owner/permission`]: { permission: "admin" },
    ...api,
  }, { HOME: cwd, USERPROFILE: cwd, ONRAILS_TRUSTED_ACCOUNTS: "", REPO });
  return spawnSync(process.execPath, [script(`coordinate/scripts/${name}.mjs`), ...args], { cwd, env: gh.env, encoding: "utf8" });
}

test("#968: own-branch accepts only claims whose edits are trusted", unixOnly, () => {
  const claim = { user: USER, body: "Claimed by the loop at 10:00 UTC · branch feat/5-work" };
  const check = (edit) => gate("own-branch", ["7", "--repo", REPO], {
    [`${API}/pulls/7`]: { number: 7, user: USER, head: { ref: "feat/5-work", sha: SHA, repo: { full_name: REPO } } },
    [`${API}/issues/5/comments`]: [{ ...claim, ...edit }],
  });
  for (const edit of [EDITED, { ...EDITED, editor: OUTSIDE }]) {
    const r = check(edit);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /No claim comment/);
  }
  assert.equal(check({ ...EDITED, editor: USER }).status, 0);
});

test("#968: agent-files refuses a weakening pass edited by an outside account", unixOnly, () => {
  const check = (editor) => gate("agent-files", ["--pr", "7"], {
    [`${API}/pulls/7`]: { head: { sha: SHA }, changed_files: 1 },
    [`${API}/pulls/7/files`]: [{ filename: "AGENTS.md" }],
    [`${API}/issues/7/labels`]: [],
    [`${API}/issues/7/comments`]: [{ user: USER, body: `Weakening review: pass @ ${SHA}`, ...EDITED, editor }],
  }, "- **Level:** full\n");
  const refused = check(OUTSIDE);
  assert.equal(refused.status, 1, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /need a.*Weakening review: pass/);
  assert.equal(check(USER).status, 0);
});

test("#968: insights harvest withholds a record whose last editor is outside", unixOnly, () => {
  const { dir } = setup();
  const harvest = (editor) => run(dir, ["harvest", "--pr", "40", "--repo", REPO], {
    [`${API}/issues/40/comments`]: [{ id: 7, user: { login: ME, id: ME_ID }, body: toLine(JOB), ...EDITED, editor }],
  });
  const refused = harvest(OUTSIDE);
  assert.equal(refused.status, 0, refused.stderr);
  assert.match(refused.stderr, /skipped outside comment/);
  assert.deepEqual(Object.values(records(dir)), [OLD]);
  assert.equal(harvest({ login: ME }).status, 0);
  assert.deepEqual(Object.values(records(dir)), [OLD, JOB]);
});

for (const checker of ["check-gate-acs", "check-issue-size"]) {
  test(`#968: ${checker} requires trusted GitHub provenance with or without --github`, () => {
    const cwd = tmp();
    const env = safeEnv({ HOME: cwd, USERPROFILE: cwd, ONRAILS_TRUSTED_ACCOUNTS: USER.login });
    const row = { number: 5, body: "**Size:** 12 lines · docs\n\n## Acceptance checks\n\n- AC-5-1: WHEN it runs THEN it prints the title\n" };
    const runCheck = (args, issue) => spawnSync(process.execPath, [script(`issues/scripts/${checker}.mjs`), ...args],
      { cwd, env, encoding: "utf8", input: JSON.stringify([issue]) });
    for (const args of [[], ["--github"]]) {
      for (const record of [row, { ...row, author: OUTSIDE }, { ...row, author: USER, ...EDITED }]) {
        const r = runCheck(args, record);
        assert.equal(r.status, 2, r.stdout + r.stderr);
        assert.equal(r.stdout, "");
      }
      assert.equal(runCheck(args, { ...row, author: USER }).status, 0, checker);
    }
  });
}

test("#968: the sweep and consistency check verify already-fetched JSON offline", () => {
  const coordinate = readFileSync(script("coordinate/SKILL.md"), "utf8");
  const consistency = readFileSync(script("issues/references/consistency.md"), "utf8");
  for (const file of [coordinate, consistency]) {
    assert.match(file, /trust\.mjs - --owner <owner> --json/);
    assert.doesNotMatch(file, /trust\.mjs --issue/);
  }
  assert.match(coordinate, /Replies:[^\n]*cached/);
  assert.match(consistency, /Reuse the saved list/);
});

test("#968: offline trust accepts owner author and editor casing from GitHub", () => {
  const cwd = tmp();
  const env = safeEnv({ HOME: cwd, USERPROFILE: cwd, ONRAILS_TRUSTED_ACCOUNTS: "" });
  const row = { user: USER, body: "Verified edit", ...EDITED, editor: { login: "OWNER" } };
  const r = spawnSync(process.execPath, [script("ask/scripts/trust.mjs"), "-", "--owner", "Owner", "--json"],
    { cwd, env, encoding: "utf8", input: JSON.stringify(row) });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout)[0].body, row.body);
});
