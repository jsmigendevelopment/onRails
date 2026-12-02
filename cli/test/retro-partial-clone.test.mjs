import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const TRUST = fileURLToPath(new URL("../../.agents/skills/ask/scripts/trust.mjs", import.meta.url));
const GATHER = fileURLToPath(new URL("../../.agents/skills/retro/scripts/retro-gather.mjs", import.meta.url));
const ACCOUNT = "approved-author";
const DATE = "2026-11-28T09:00:00Z";

function partialClone() {
  const dir = tmp("onrails-retro-partial-");
  const origin = join(dir, "origin");
  const clone = join(dir, "clone");
  const home = join(dir, "home");
  for (const folder of [origin, home]) mkdirSync(folder);
  const global = join(dir, "empty.gitconfig");
  writeFileSync(global, "");
  const env = safeEnv({ HOME: home, GIT_CONFIG_GLOBAL: global, GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
    GIT_NO_LAZY_FETCH: undefined, GIT_AUTHOR_DATE: DATE, GIT_COMMITTER_DATE: DATE, ONRAILS_TRUSTED_ACCOUNTS: "" });
  const run = (cmd, args, cwd, extra) => spawnSync(cmd, args, {
    cwd, env: { ...env, ...extra }, encoding: "utf8", timeout: 15000, stdio: ["ignore", "pipe", "pipe"],
  });
  const git = (cwd, ...args) => {
    const out = run("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], cwd);
    assert.equal(out.status, 0, out.stderr);
    return out.stdout.trim();
  };
  git(origin, "init", "--quiet", "--template=", "-b", "main");
  git(origin, "config", "uploadpack.allowFilter", "true");
  git(origin, "config", "uploadpack.allowAnySHA1InWant", "true");
  writeFileSync(join(origin, "file"), "old\n");
  git(origin, "add", "file");
  git(origin, "commit", "--quiet", "-m", "historical tree");
  const historicalTree = git(origin, "rev-parse", "HEAD^{tree}");
  writeFileSync(join(origin, "file"), "new\n");
  git(origin, "commit", "--quiet", "-am", "current tree");
  git(dir, "clone", "--quiet", "--template=", "--filter=tree:0", pathToFileURL(origin).href, clone);
  mkdirSync(join(clone, ".onrails"));
  writeFileSync(join(clone, ".gitignore"), ".onrails/trust.local.json\n");
  writeFileSync(join(clone, ".onrails", "trust.local.json"), JSON.stringify({ accounts: [ACCOUNT] }));
  const missingTree = () => git(clone, "rev-list", "--objects", "--missing=print", "HEAD").split("\n").includes(`?${historicalTree}`);
  assert.ok(missingTree(), "the reachable origin really has a promised tree missing from the checkout");
  const trace = join(dir, "git-trace.jsonl");
  writeFileSync(trace, "");
  const node = (script, ...args) => run(process.execPath, [script, ...args], clone, { GIT_TRACE2_EVENT: trace });
  const gitStarts = () => readFileSync(trace, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse)
    .filter((event) => event.event === "start" || event.event === "child_start").map((event) => event.argv ?? []);
  return { clone, git, node, missingTree, gitStarts };
}

test("Standalone trust verifies a gitignored approval by reading a promised tree", () => {
  const { clone, node, missingTree, gitStarts } = partialClone();
  const issue = join(clone, "issue.json");
  const comment = { id: 81, user: { login: ACCOUNT, type: "User" }, body: "Approved comment", lastEditedAt: null, editor: null };
  writeFileSync(issue, JSON.stringify({
    number: 7, user: { login: "owner", type: "User" }, body: "Issue body", lastEditedAt: null, editor: null, comments: [comment],
  }));

  const out = node(TRUST, issue, "--owner", "owner");
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /comment 81: trusted approved-author/);
  assert.match(out.stdout, /Approved comment/);
  assert.equal(out.stderr, "");
  assert.ok(gitStarts().some((argv) => argv.includes("fetch")), "the history check can use the promised origin");
  assert.equal(missingTree(), false);
});

for (const marker of ["remote.origin.promisor", "extensions.partialClone"]) {
  test(`AC-1178-4: retro skips every object walk in a partial clone marked by ${marker}`, () => {
    const { clone, git, node, missingTree, gitStarts } = partialClone();
    if (marker === "extensions.partialClone") {
      git(clone, "config", "--unset", "remote.origin.promisor");
      git(clone, "config", "extensions.partialClone", "origin");
    }
    const refs = () => git(clone, "for-each-ref", "--format=%(refname) %(objectname) %(symref)");
    const before = refs();
    const out = node(GATHER, "--scope", "run", "--since", "1d", "--now", "2026-11-29T00:00:00Z", "--json");
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(gitStarts().filter((argv) => argv.some((arg) => ["show-ref", "log", "rev-list", "fetch"].includes(arg))), []);
    assert.match(out.stderr, /^warning: .*partial clone[^\n]*\n$/);
    const data = JSON.parse(out.stdout);
    assert.equal(data.commitRef, null);
    assert.deepEqual(data.commits, []);
    assert.ok(missingTree(), "the promised tree is still missing");
    assert.equal(refs(), before);
  });
}
