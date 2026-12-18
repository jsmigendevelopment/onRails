import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { fakeGh, put, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { JOB, ME, ME_ID, OLD, records, run, setup } from "./insights-land-fakes.mjs";
import { toLine } from "../src/insights-record.mjs";
import { guardCheckout, onMain } from "./full-row-fakes.mjs";

const script = (path) => fileURLToPath(new URL(`../../.agents/skills/${path}`, import.meta.url));
const SHA = "c".repeat(40);
const REPO = "acme/app";
const API = `repos/${REPO}`;
const USER = { login: "owner", id: 1, type: "User" };
const STATUS_UPDATE = { created_at: "2026-11-27T10:00:00Z", updated_at: "2026-11-27T11:00:00Z" };
const EDITED = { ...STATUS_UPDATE, lastEditedAt: STATUS_UPDATE.updated_at };
const OUTSIDE = { login: "outside-writer", type: "User" };
// A folder trust.mjs can tell is a project, so the approvals in ONRAILS_TRUSTED_ACCOUNTS count.
const project = () => {
  const cwd = tmp();
  mkdirSync(join(cwd, ".onrails"));
  return cwd;
};

function gate(name, args, api, stack) {
  const cwd = tmp();
  const created = spawnSync("git", ["init", "-q"], { cwd, encoding: "utf8", env: safeEnv() });
  assert.equal(created.status, 0, created.stderr);
  if (stack) put(cwd, "docs/stack.md", stack);
  const guard = stack ? guardCheckout() : null; // main's commit, with the person's row naming Full (#1607)
  const gh = fakeGh(tmp(), {
    ...(guard && onMain(API, guard.sha)),
    [API]: { owner: USER, default_branch: "main" },
    [`${API}/collaborators/owner/permission`]: { permission: "admin" },
    ...api,
  }, { HOME: cwd, USERPROFILE: cwd, ONRAILS_TRUSTED_ACCOUNTS: "", REPO });
  return spawnSync(process.execPath, [guard ? join(dirname(guard.script), `${name}.mjs`) : script(`coordinate/scripts/${name}.mjs`), ...args], { cwd, env: gh.env, encoding: "utf8" });
}

test("#968: own-branch accepts only claims whose edits are trusted", unixOnly, () => {
  const claim = { user: USER, body: "Claimed by the loop at 10:00 UTC · branch feat/5-work" };
  const check = (edit) => gate("own-branch", ["7", "--repo", REPO], {
    [`${API}/pulls/7`]: { number: 7, commits: 1, user: USER, head: { ref: "feat/5-work", sha: SHA, repo: { full_name: REPO } } },
    [`${API}/pulls/7/commits`]: [{ sha: SHA, author: USER, committer: USER, commit: { verification: { verified: false } } }],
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

test("#968 round 2: a pass cannot hide an edited fail at the same head", unixOnly, () => {
  const pass = { user: USER, body: `Weakening review: pass @ ${SHA}`, node_id: "IC_pass" };
  const fail = { user: USER, body: `Weakening review: fail @ ${SHA} (typo fixed)`, node_id: "IC_fail", ...STATUS_UPDATE };
  const check = (...nodes) => gate("agent-files", ["--pr", "7"], {
    [`${API}/pulls/7`]: { head: { sha: SHA }, changed_files: 1 },
    [`${API}/pulls/7/files`]: [{ filename: "AGENTS.md" }],
    [`${API}/issues/7/labels`]: [],
    [`${API}/issues/7/comments`]: [pass, fail],
    "-": { data: { nodes: [
      { id: pass.node_id, body: pass.body, lastEditedAt: null, editor: null }, ...nodes,
    ] } },
  }, "- **Level:** full\n");
  const edited = { id: fail.node_id, body: fail.body, lastEditedAt: EDITED.updated_at };
  for (const nodes of [[], [{ ...edited, editor: null }], [{ ...edited, editor: OUTSIDE }]]) {
    const r = check(...nodes);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /can't verify an edited verdict/i);
    assert.doesNotMatch(r.stderr, /typo fixed/);
  }
  const ownerEdit = check({ ...edited, editor: USER });
  assert.equal(ownerEdit.status, 1);
  assert.match(ownerEdit.stderr, /weakening review failed/i);
});

test("#968 round 2: a valid claim cannot hide a claim with an unverified editor", unixOnly, () => {
  const claim = { user: USER, body: "Claimed by the loop at 10:00 UTC · branch feat/5-work" };
  const r = gate("own-branch", ["7", "--repo", REPO], {
    [`${API}/pulls/7`]: { number: 7, user: USER, head: { ref: "feat/5-work", sha: SHA, repo: { full_name: REPO } } },
    [`${API}/issues/5/comments`]: [claim, { ...claim, lastEditedAt: EDITED.updated_at }],
  });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /can't verify an edited claim/i);
});

test("#968 round 2: a status update preserves a trusted PR's issue link", unixOnly, () => {
  const r = gate("pr-rules", ["7", "--repo", REPO, "--head", SHA], {
    // This repo has changelog.d/README.md, so #1431's fragment rule applies: the label opts this code-only change out.
    [`${API}/pulls/7`]: { number: 7, node_id: "PR_7", user: USER, body: "Closes #5", labels: [{ name: "status:in-progress" }, { name: "no-changelog" }],
      head: { sha: SHA, ref: "feat/5-work" }, changed_files: 1, additions: 1, deletions: 1, ...STATUS_UPDATE },
    "-": { data: { nodes: [{ id: "PR_7", body: "Closes #5", lastEditedAt: null, editor: null }] } },
    [`${API}/pulls/7/files`]: [{ filename: "src/check.mjs", status: "modified", additions: 1, deletions: 1, patch: "@@ -1 +1 @@\n-before\n+after" }],
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /closes #5 from feat\/5-work/);
});

test("#968 round 2: a label change preserves a trusted issue's Modules line", unixOnly, () => {
  const r = gate("overlap", ["5", "--repo", REPO, "--in-flight", "6"], {
    [API]: { owner: USER, default_branch: "main" },
    [`${API}/issues/5`]: { node_id: "I_5", user: USER, body: "Modules: src/checks", labels: [{ name: "status:ready" }], ...STATUS_UPDATE },
    [`${API}/issues/6`]: { user: USER, body: "Modules: docs", editor: null, lastEditedAt: null },
    "-": { data: { nodes: [{ id: "I_5", body: "Modules: src/checks", lastEditedAt: null, editor: null }] } },
    [`${API}/git/matching-refs/heads`]: [],
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /#5 can start \(modules src\/checks\)/);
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
    const cwd = project();
    const env = safeEnv({ HOME: cwd, USERPROFILE: cwd, ONRAILS_TRUSTED_ACCOUNTS: USER.login });
    const unedited = { editor: null, lastEditedAt: null };
    const row = { number: 5, body: "**Size:** 12 lines · docs\n\n## Acceptance checks\n\n- AC-5-1: WHEN it runs THEN it prints the title\n" };
    const runCheck = (args, issue) => spawnSync(process.execPath, [script(`issues/scripts/${checker}.mjs`), ...args],
      { cwd, env, encoding: "utf8", input: JSON.stringify([issue]) });
    for (const args of [[], ["--github"]]) {
      for (const record of [row, { ...row, author: OUTSIDE }, { ...row, author: USER, ...EDITED }]) {
        const r = runCheck(args, record);
        assert.equal(r.status, 2, r.stdout + r.stderr);
        assert.equal(r.stdout, "");
      }
      assert.equal(runCheck(args, { ...row, author: USER, ...unedited }).status, 0, checker);
    }
  });
}

for (const checker of ["check-gate-acs", "check-issue-size"]) {
  test(`#968 nit: ${checker} refuses an invalid UTF-8 issue snapshot`, () => {
    const cwd = project();
    const env = safeEnv({ HOME: cwd, USERPROFILE: cwd, ONRAILS_TRUSTED_ACCOUNTS: USER.login });
    const row = { number: 5, author: USER, title: "ISSUE_TITLE",
      body: "**Size:** 12 lines · docs\n\n## Acceptance checks\n\n- AC-5-1: WHEN it runs THEN it prints the title\n" };
    const [before, after] = JSON.stringify([row]).split(row.title);
    const input = Buffer.concat([Buffer.from(before), Buffer.from([0xff]), Buffer.from(after)]);
    const r = spawnSync(process.execPath, [script(`issues/scripts/${checker}.mjs`), "--github"], { cwd, env, encoding: "utf8", input });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /UTF-8/i);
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

test("#968 round 2: QA verifies the saved issue and PR comments offline", () => {
  const qa = readFileSync(script("qa/SKILL.md"), "utf8") + readFileSync(script("qa/references/pre-merge.md"), "utf8");
  const coordinate = readFileSync(script("coordinate/SKILL.md"), "utf8");
  assert.match(qa, /saved issue JSON[^\n]*trust\.mjs - --owner <owner> --json/);
  assert.match(qa, /saved pull request comments[^\n]*trust\.mjs - --owner <owner> --json/);
  assert.doesNotMatch(qa, /trust\.mjs --(?:issue|pr)|\bgh (?:api|pr view|issue view)\b/);
  assert.match(coordinate, /\*\*Acceptance\*\*[^\n]*saved issue JSON and pull request comments/);
});

test("#968 round 2: back verifies overdue handoffs from the cached issue comments", () => {
  const back = readFileSync(script("back/SKILL.md"), "utf8");
  const sweep = back.split("\n").find((line) => line.includes("**the orphan sweep:**"));
  assert.match(sweep, /cached issue JSON[^\n]*trust\.mjs - --owner <owner> --json/);
  assert.doesNotMatch(back, /trust\.mjs --(?:issue|pr)/);
});
