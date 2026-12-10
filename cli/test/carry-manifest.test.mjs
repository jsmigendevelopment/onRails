// #1741: the shared merge proof (insights-carry.mjs merge()) accepts a catch-up whose only conflict is
// plugin/cli/kit/manifest.json when the head's whole tree is git's merged tree with that one file replaced by
// manifest-merge.mjs's merge. carry carries the review, `agent-files.mjs gate` the weakening pass, and
// `evidence.mjs verify` counts nothing as changed by the merge. A hand edit anywhere else, a forged manifest or a
// second conflict refuses in all three, as today. Set-up: manifest-merge-fakes.mjs and insights-carry-fakes.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { fakeGh, nodeOnly, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { GIT_ENV, at, carry, oldGitCarry, push } from "./insights-carry-fakes.mjs";
import { JOB, REVIEW, SCRIPTS, git, json, pathOf, put, run } from "./insights-land-fakes.mjs";
import { mainCommit, onMain } from "./full-row-fakes.mjs";
import { BASE, MANIFEST, MERGED, OURS, THEIRS, h, handEdit, manifestBranch, ruleMerge, text } from "./manifest-merge-fakes.mjs";

const P = "repos/acme/app";
const EVIDENCE = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/evidence.mjs", import.meta.url));
const stackFile = (t) => ({ type: "file", encoding: "base64", path: "docs/stack.md", content: Buffer.from(t).toString("base64") });

/** `agent-files.mjs gate` from the coordinator's checkout of main, on Full, with a writer's pass at fx.from (as #478's tests). */
function gate(fx, head) {
  const fake = fakeGh(tmp("onrails-gh-"), {
    ...onMain(P, mainCommit(fx.dir)),
    [`${P}/pulls/40`]: { head: { sha: head }, base: { sha: "e".repeat(40), ref: "main" }, changed_files: 1 },
    [`${P}/pulls/40/files`]: [{ filename: ".agents/skills/build/SKILL.md", status: "modified" }],
    [`${P}/issues/40/comments`]: [{ user: { login: "writer" }, editor: null, lastEditedAt: null, body: `Weakening review: pass @ ${fx.from}` }],
    [`${P}/issues/40/labels`]: [],
    [`${P}/contents/docs/stack.md`]: stackFile("## Automation level\n\n- **Level:** full\n"),
    [`${P}/collaborators/writer/permission`]: { permission: "write" },
  }, { HOME: fx.dir, USERPROFILE: fx.dir, ONRAILS_TRUSTED_ACCOUNTS: "writer" });
  return spawnSync(process.execPath, [join(fx.dir, SCRIPTS, "agent-files.mjs"), "gate", "40", "--repo", "acme/app", "--head", head], { cwd: fx.dir, encoding: "utf8", env: fake.env });
}

const evEnv = () => safeEnv({ ...GIT_ENV }, { bins: [nodeOnly()] });

/**
 * The branch's builder evidence: a passing `node -e 0` record at its head, committed and pushed. The evidence commit is
 * then the reviewed sha: fx.from moves to it, with the reviewer's job and review records there.
 */
function withEvidence(fx) {
  const r = spawnSync(process.execPath, [EVIDENCE, "run", "--issue", "7", "--", "node", "-e", "0"], { cwd: fx.seed, encoding: "utf8", env: evEnv() });
  assert.equal(r.status, 0, r.stderr);
  git(fx.seed, "add", "-A");
  git(fx.seed, "commit", "-q", "-m", "the builder's records");
  const from = push(fx);
  [JOB, REVIEW].forEach((rec, i) => put(fx.dir, pathOf({ ...rec, sha: from }, `b0000${i}`), json({ ...rec, sha: from })));
  return { ...fx, from };
}

/** `evidence.mjs verify` as the gate runs it: from main's checkout, brought up to main, with the head only fetched. */
function verify(fx, head) {
  git(fx.dir, "merge", "-q", "--ff-only", "origin/main");
  const file = join(tmp("onrails-body-"), "body.md");
  writeFileSync(file, "## Summary\nstuff\n\nChecks:\n- node -e 0\n");
  return spawnSync(process.execPath, [EVIDENCE, "verify", "9", "--repo", "acme/app", "--sha", head, "--body-file", file], { cwd: fx.dir, encoding: "utf8", env: evEnv() });
}

/** All three callers refuse `head`; carry and the gate say `why`, and carry names `path` when given. */
function allRefuse(fx, head, why, path) {
  const c = carry(fx.dir, fx.from, head);
  assert.equal(c.status, 1, `carry: ${c.stdout}${c.stderr}`);
  assert.match(c.stderr, why, "carry says why");
  if (path) assert.ok(c.stderr.includes(path), `carry names ${path}: ${c.stderr}`);
  assert.equal(at(fx.dir, head).length, 0, "carry writes nothing");
  const g = gate(fx, head);
  assert.equal(g.status, 1, `gate: ${g.stdout}`);
  assert.match(g.stderr, why, "the gate says why");
}

test("AC-1741-4: WHEN a merge conflicts only in the manifest and the head's tree is git's merged tree with the computed manifest THEN carry carries the review", unixOnly, () => {
  const fx = manifestBranch();
  const head = ruleMerge(fx);
  assert.equal(git(fx.seed, "show", `${head}:${MANIFEST}`) + "\n", MERGED, "step 7's sentence wrote the rule's merge");
  const r = carry(fx.dir, fx.from, head);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const made = at(fx.dir, head);
  assert.deepEqual(made.map((m) => m.kind).sort(), ["job", "review"], "the job and the review, never a check");
  assert.equal(made.find((m) => m.kind === "job").job, "carry-review");
});

test("AC-1741-4: the same merge carries the weakening pass in agent-files.mjs gate", unixOnly, () => {
  const fx = manifestBranch();
  const head = ruleMerge(fx);
  const r = gate(fx, head);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(r.stdout.includes(fx.from) && r.stdout.includes(head), r.stdout);
});

test("AC-1741-4: the same merge counts no path as changed in evidence.mjs verify", unixOnly, () => {
  const fx = withEvidence(manifestBranch());
  const head = ruleMerge(fx);
  const r = verify(fx, head);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("AC-1741-4 (threat 2): WHEN the head also has one changed line in another file THEN all three refuse, and carry names it", unixOnly, () => {
  // app.txt only the branch changed, main.txt only main changed, shared.txt both changed cleanly, extra.txt is new.
  const files = { feature: { "shared.txt": "branch\nb\nc\nd\ne\n" }, onMain: { "shared.txt": "a\nb\nc\nd\nmain\n" }, extra: { "shared.txt": "a\nb\nc\nd\ne\n" } };
  for (const path of ["app.txt", "main.txt", "shared.txt", "extra.txt"]) {
    const fx = withEvidence(manifestBranch(files));
    const head = ruleMerge(fx, handEdit(path));
    allRefuse(fx, head, /a change of its own/, path);
    const v = verify(fx, head);
    assert.equal(v.status, 1, `verify, ${path}: ${v.stdout}`);
    assert.ok(v.stdout.includes(path), `verify names ${path}: ${v.stdout}`);
  }
});

test("#1741 threat 1: a resolved manifest with a key or value neither side had carries nothing", unixOnly, () => {
  const merged = JSON.parse(MERGED);
  for (const core of [{ ...merged.core, "evil.md": h(9) }, { ...merged.core, "AGENTS.md": h(9) }]) {
    const fx = withEvidence(manifestBranch());
    const head = ruleMerge(fx, (seed) => put(seed, MANIFEST, text({ core, templates: merged.templates })));
    allRefuse(fx, head, /a change of its own/, MANIFEST);
    assert.equal(verify(fx, head).status, 1, "verify");
  }
});

test("AC-1741-4 (threat 3): WHEN the merge also conflicts in another file THEN all three refuse as today", unixOnly, () => {
  const fx = withEvidence(manifestBranch({ feature: { "README.md": "feature\n" }, onMain: { "README.md": "main\n" } }));
  const r = spawnSync("git", ["merge", "-q", "--no-edit", "origin/main"], { cwd: fx.seed, encoding: "utf8", env: safeEnv(GIT_ENV) });
  assert.equal(r.status, 1);
  put(fx.seed, MANIFEST, MERGED);
  put(fx.seed, "README.md", "main\n");
  git(fx.seed, "add", "-A");
  git(fx.seed, "commit", "-q", "--no-edit");
  const head = push(fx);
  allRefuse(fx, head, /conflicts/);
  assert.equal(verify(fx, head).status, 1, "verify");
});

test("#1741 threat 4: both sides changing one hash differently stays a conflict, whatever the head holds", unixOnly, () => {
  const fx = manifestBranch({ ours: text({ core: { "AGENTS.md": h(7) } }), theirs: text({ core: { "AGENTS.md": h(8) } }) });
  const r = spawnSync("git", ["merge", "-q", "--no-edit", "origin/main"], { cwd: fx.seed, encoding: "utf8", env: safeEnv(GIT_ENV) });
  assert.equal(r.status, 1);
  put(fx.seed, MANIFEST, text({ core: { "AGENTS.md": h(8) } }));
  git(fx.seed, "add", "-A");
  git(fx.seed, "commit", "-q", "--no-edit");
  allRefuse(fx, push(fx), /conflicts/);
});

test("#1741 threat 6: a file that only looks like the manifest is an ordinary conflict, even resolved by the rule", unixOnly, () => {
  // The real manifest doesn't change; the look-alike holds the same three versions and gets the rule's merge.
  for (const path of ["plugin/cli/kit/Manifest.json", "cli/kit/manifest.json", "plugin/cli/kit/sub/manifest.json"]) {
    const fx = manifestBranch({ ours: BASE, theirs: BASE, extra: { [path]: BASE }, feature: { [path]: OURS }, onMain: { [path]: THEIRS } });
    const r = spawnSync("git", ["merge", "-q", "--no-edit", "origin/main"], { cwd: fx.seed, encoding: "utf8", env: safeEnv(GIT_ENV) });
    assert.equal(r.status, 1, `${path} conflicts`);
    put(fx.seed, path, MERGED);
    git(fx.seed, "add", "-A");
    git(fx.seed, "commit", "-q", "--no-edit");
    allRefuse(fx, push(fx), /conflicts/);
  }
});

test("#1741 threat 7: the carried merge still needs its own check record; carry never makes one", unixOnly, () => {
  const fx = manifestBranch();
  const head = ruleMerge(fx);
  assert.equal(carry(fx.dir, fx.from, head).status, 0);
  const has = run(fx.dir, ["has-records", "--pr", "40", "--sha", head]);
  assert.equal(has.status, 1, has.stdout);
  assert.match(has.stdout + has.stderr, /check/);
});

test("#1741: under a git with no merge-tree --write-tree a manifest-only conflict carries nothing, as today", unixOnly, () => {
  const fx = manifestBranch();
  const head = ruleMerge(fx);
  const r = oldGitCarry(fx.dir, fx.from, head);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /conflicts/);
  assert.deepEqual(r.left, [], "the temp folder is gone");
});
