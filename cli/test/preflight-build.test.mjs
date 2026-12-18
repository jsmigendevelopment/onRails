import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { backSys, fixture } from "./preflight-back-fixture.mjs";
import { BLOCKED, HEALTHY } from "./preflight-fakes.mjs";
import { put, read } from "./helpers.mjs";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const skill = read(repo, ".agents/skills/build/SKILL.md");
const step = skill.slice(skill.indexOf("\n0. **Preflight:**"), skill.indexOf("\n1. **Read the issue"));
const commands = [...step.matchAll(/`node \.agents\/skills\/ask\/scripts\/preflight\.mjs ([^`]+)`/g)]
  .map(([, args]) => args.split(" "));
const [preflight, markRead] = commands;
const guide = read(repo, ".agents/skills/ask/references/preflight.md");
const rerun = guide.split("\n").find((line) => line.startsWith("- **Run preflight again**"));
const [, retry] = /`build`[^\n]*?rerun `(--[^`]+)`/.exec(rerun ?? "") ?? [];

function buildFixture() {
  const { root, dir, cache, git, run } = fixture();
  put(dir, "docs/state.md", "# State\n\n- **Environment:** ok · checked 2026-01-01T00:00Z · other · fp 000000000000\n");
  git(dir, "add", "docs/state.md");
  git(dir, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--quiet", "-m", "Stale preflight record");
  const worktree = (name) => {
    const cwd = join(root, name);
    git(dir, "worktree", "add", "--quiet", "--detach", cwd);
    return cwd;
  };
  const probe = async (cwd) => {
    const result = await run({ cwd, flags: [...preflight, "--json"] });
    assert.equal(result.code, 0, result.output);
    return { report: JSON.parse(result.output), calls: result.calls };
  };
  const mark = async (cwd) => {
    const result = await run({ cwd, flags: markRead });
    assert.equal(result.code, 0, result.output);
  };
  return { cache, git, worktree, probe, mark, run };
}

test("AC-2358-1: the documented preflight sequence keeps a linked worktree clean", async () => {
  assert.equal(commands.length, 2, "expected the preflight and mark-read commands in build step 0");
  const { cache, git, worktree, probe, mark } = buildFixture();
  const cwd = worktree("build");
  const status = () => git(cwd, "status", "--porcelain");
  assert.equal(status(), "");

  const first = await probe(cwd);
  assert.equal(status(), "", "the initial preflight changed the worktree");
  assert.equal(first.report.read, false);
  assert.ok(first.calls.length, "the stale environment record must trigger probes");
  const records = readdirSync(cache);
  assert.equal(records.length, 1);

  await mark(cwd);
  assert.equal(status(), "", "marking the worktree read changed it");
  assert.ok(markRead.includes("--record-local"), "the documented mark-read command uses local mode");
  const checked = await probe(cwd);
  assert.equal(status(), "", "the marked-read preflight changed the worktree");
  assert.equal(checked.report.read, true);
  assert.ok(checked.calls.length, "marking read changes the sandbox fingerprint");

  assert.deepEqual(readdirSync(cache), records);
  const record = JSON.parse(read(cache, records[0]));
  assert.equal(record.gitWriteVerified, true);
  assert.ok(record.environment.includes(` · fp ${checked.report.fingerprint}`));
});

test("AC-2358-1: a failed build preflight and the guide's retry keep a linked worktree clean", async () => {
  assert.ok(retry, "expected the preflight guide to name the build rerun flags");
  const { git, worktree, mark, run } = buildFixture();
  const cwd = worktree("build");
  const status = () => git(cwd, "status", "--porcelain");
  await mark(cwd);

  const failed = await run({ cwd, flags: preflight, system: backSys({ answers: { ...HEALTHY, "npm view": BLOCKED["npm view"] } }) });
  assert.equal(failed.code, 1, failed.output);
  assert.equal(status(), "", "the failed preflight changed the worktree");

  const retried = await run({ cwd, flags: retry.split(" ") });
  assert.equal(retried.code, 0, retried.output);
  assert.ok(retried.calls.length, "the failed record must not skip the retry's probes");
  assert.equal(status(), "", "the documented retry changed the worktree");
});

test("AC-2358-2: each linked worktree reuses only its own passing preflight record", async () => {
  const { cache, worktree, probe, mark } = buildFixture();
  const first = worktree("build");
  await mark(first);
  const { report: checked } = await probe(first);
  const [recordName] = readdirSync(cache);
  const record = read(cache, recordName);

  const cached = await probe(first);
  assert.equal(cached.report.skipped, true);
  assert.equal(cached.report.fingerprint, checked.fingerprint);
  assert.deepEqual(cached.calls, []);

  const second = worktree("other-build");
  await mark(second);
  const other = await probe(second);
  assert.equal(other.report.fingerprint, checked.fingerprint);
  assert.ok(other.calls.length, "the second worktree must run probes despite the matching fingerprint");
  assert.equal(readdirSync(cache).length, 2);
  assert.equal(read(cache, recordName), record);
  assert.equal((await probe(second)).report.skipped, true);
});

test("AC-2358-3: the shipped build skills match the updated source", () => {
  for (const copy of [
    ".claude/skills/build/SKILL.md",
    "plugin/cli/kit/files/core/.agents/skills/build/SKILL.md",
    "plugin/cli/kit/files/core/.claude/skills/build/SKILL.md",
  ]) {
    assert.ok(read(repo, copy) === skill, `${copy} differs from the master build skill`);
  }
});
