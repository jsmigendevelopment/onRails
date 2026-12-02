import assert from "node:assert/strict";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { findCommand } from "../src/system.mjs";
import { execFileSync, spawnSync } from "./child.mjs";
import { fake, put, safeEnv, tmp, unixOnly } from "./helpers.mjs";

const SKILL = fileURLToPath(new URL("../../.agents/skills/retro/", import.meta.url));
const BEFORE = "2026-11-27T23:00:00Z";
const START = "2026-11-28T00:00:00Z";
const IN = "2026-11-28T12:00:00Z";
const END = "2026-11-29T00:00:00Z";
const AFTER = "2026-11-29T01:00:00Z";
const WINDOW = ["--since", START, "--until", END, "--now", END];
const PROCESS_LIMIT = 15_000;
const LOCAL_WARNING = /^warning: .*counting local commits/im;

function git(dir, args, at) {
  return execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], {
    cwd: dir, encoding: "utf8", timeout: PROCESS_LIMIT, stdio: ["ignore", "pipe", "pipe"],
    env: safeEnv({
      GIT_CONFIG_GLOBAL: join(dir, "unused-git-config"), GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at,
    }),
  }).trim();
}

function repo() {
  const dir = tmp("onrails retro repo ");
  git(dir, ["init", "-q", "-b", "main"]);
  return dir;
}

function commit(dir, at, subject) {
  git(dir, ["commit", "-q", "--allow-empty", "-m", subject], at);
  return git(dir, ["rev-parse", "HEAD"]);
}

function run(dir, args = [], { cwd = dir, bins = [], env = {} } = {}) {
  // Redirect as a caller can from the shell, including on runners where Node cannot write to socket-backed pipes.
  const output = tmp("onrails retro output ");
  const [stdout, stderr] = ["stdout", "stderr"].map((name) => join(output, name));
  const fds = [openSync(stdout, "w"), openSync(stderr, "w")];
  try {
    const result = spawnSync(process.execPath, [join(SKILL, "scripts/retro-gather.mjs"), "--scope", "window", ...WINDOW, "--dir", dir, ...args], {
      cwd, timeout: PROCESS_LIMIT, stdio: ["ignore", ...fds], env: safeEnv(env, { bins }),
    });
    const err = readFileSync(stderr, "utf8");
    assert.ifError(result.error);
    assert.equal(result.status, 0, err);
    return { stdout: readFileSync(stdout, "utf8"), stderr: err };
  } finally {
    for (const fd of fds) closeSync(fd);
  }
}

const json = (dir, args = [], options) => JSON.parse(run(dir, [...args, "--json"], options).stdout);
const shas = (report) => report.commits.map(({ sha }) => sha);

function tracking(dir) {
  const local = commit(dir, START, "local");
  const main = commit(dir, IN, "main tip");
  git(dir, ["update-ref", "refs/remotes/origin/main", main]);
  const master = commit(dir, IN, "master tip");
  git(dir, ["update-ref", "refs/remotes/origin/master", master]);
  git(dir, ["reset", "--hard", "-q", local]);
  const primary = commit(dir, IN, "default branch tip");
  git(dir, ["update-ref", "refs/remotes/origin/primary", primary]);
  git(dir, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/primary"]);
  git(dir, ["reset", "--hard", "-q", local]);
  return { local, main, master, primary };
}

test("AC-1178-1: WHEN local main is behind THEN retro counts the tracking tip's history and reports how far behind it is", async (t) => {
  const dir = repo();
  const { local, main, master, primary } = tracking(dir);
  await t.test("origin/HEAD selects the default branch", () => {
    const text = run(dir).stdout;
    assert.match(text, /^behind by 1$/m);
    assert.match(text, /^commits: 2 \[git log\]$/m);
    const report = json(dir);
    assert.deepEqual(shas(report), [primary, local]);
    assert.equal(report.behind, 1);
  });
  await t.test("origin/main wins without origin/HEAD", () => {
    git(dir, ["symbolic-ref", "--delete", "refs/remotes/origin/HEAD"]);
    assert.deepEqual(shas(json(dir)), [main, local]);
  });
  await t.test("origin/master is the last fallback", () => {
    git(dir, ["update-ref", "-d", "refs/remotes/origin/main"]);
    const report = json(dir);
    assert.deepEqual(shas(report), [master, main, local]);
    assert.equal(report.behind, 2);
  });
  await t.test("a tracking tip at HEAD needs no behind line", () => {
    git(dir, ["update-ref", "refs/remotes/origin/master", local]);
    const out = run(dir);
    assert.match(out.stdout, /^commits: 1 \[git log\]$/m);
    assert.doesNotMatch(out.stdout + out.stderr, /behind by/);
  });
});

function pullList(dir, ...entries) {
  const file = join(dir, "prs.json");
  const pulls = entries.map(([number, mergedAt]) => ({
    number, title: `Owner's change ${number}`, user: { login: "retro-owner" }, editor: null, lastEditedAt: null,
    createdAt: "2026-11-26T00:00:00Z", mergedAt,
  }));
  writeFileSync(file, JSON.stringify(pulls));
  return ["--prs", file];
}

function saveRecord(dir, name, at, fields) {
  put(dir, `docs/insights/${at.slice(0, 10)}/${name}.json`, JSON.stringify({
    v: 1, at: new Date(at).toISOString(), model: "unknown", effort: "unknown", ...fields,
  }));
}

function review(dir, number, at, round = 1) {
  saveRecord(dir, `review-${number}-${round}`, at, { kind: "review", pr: number, round, verdict: "pass", must: 0, nice: 0 });
}

function trackHead(dir) {
  git(dir, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
}

test("AC-1178-2: WHEN merges have missing review records THEN retro counts PRs without reviews", () => {
  const dir = repo();
  commit(dir, IN, "local");
  trackHead(dir);
  review(dir, 1, START);
  review(dir, 1, IN, 2);
  saveRecord(dir, "check-2", IN, { kind: "check", pr: 2, commands: [] });
  const args = pullList(dir, [1, IN], [2, IN], [3, IN], [4, END]);
  const report = json(dir, args);
  assert.equal(report.pulls.merged.length, 3);
  assert.equal(report.insights.reviews.total, 2);
  assert.match(run(dir, args).stdout, /^records not landed: 2 PRs$/m);
  assert.equal(report.recordsNotLanded, 2);
});

test("AC-1178-3: WHEN tracking data is missing or fetch failed THEN retro warns once and counts local data", async (t) => {
  for (const [name, track, failed] of [["no tracking ref", false, false], ["fetch failed", true, true], ["both", false, true]]) {
    await t.test(name, () => {
      const dir = repo();
      const local = commit(dir, START, "local");
      if (track) {
        commit(dir, IN, "stale tracked commit");
        trackHead(dir);
        git(dir, ["reset", "--hard", "-q", local]);
      }
      const args = failed ? ["--fetch-failed"] : [];
      const out = run(dir, args);
      assert.match(out.stdout, /^commits: 1 \[git log\]$/m);
      assert.match(out.stderr, LOCAL_WARNING);
      assert.equal(out.stderr.trim().split("\n").length, 1);
      assert.match(out.stderr, failed ? /fetch failed/i : /no origin tracking ref/i);
      const report = json(dir, args);
      assert.deepEqual(shas(report), [local]);
      assert.equal(report.behind, null);
      assert.deepEqual(report.warnings, [out.stderr.trim()]);

      const quietArgs = ["--since", END, "--until", AFTER, ...args];
      const quiet = run(dir, quietArgs);
      assert.match(quiet.stdout, /^nothing to retro: [^\n]+\n$/);
      assert.equal(quiet.stderr, out.stderr);
      const quietReport = json(dir, quietArgs);
      assert.equal(quietReport.quiet, true);
      assert.deepEqual(quietReport.warnings, report.warnings);
    });
  }
});

/** Log attempted commands before allowing local reads through to the real Git. */
function watchGit() {
  const bin = tmp("onrails retro tools ");
  const log = join(bin, "calls");
  const gitPath = findCommand("git");
  assert.ok(gitPath);
  fake(bin, "git", `#!/bin/sh
printf '%s|%s|%s\\n' "$*" "$GIT_DIR" "$GIT_WORK_TREE" >> "$RETRO_CALLS"
case "$*" in
  "remote get-url origin"|"rev-parse --git-common-dir"|"rev-parse --show-toplevel") ;;
  "show-ref --verify --hash refs/remotes/origin/HEAD"|"show-ref --verify --hash refs/remotes/origin/main"|"show-ref --verify --hash refs/remotes/origin/master") ;;
  "rev-list --count HEAD.."*) ;;
  "log --since="*" --until="*" --format=%H%x09%cI%x09%s"*) ;;
  *) printf 'blocked: %s\\n' "$*" >> "$RETRO_CALLS"; exit 1 ;;
esac
exec "$RETRO_REAL_GIT" "$@"
`);
  return {
    bin, log, bins: [bin],
    env: { RETRO_CALLS: log, RETRO_REAL_GIT: gitPath },
  };
}

function gitCalls(watch) {
  const raw = readFileSync(watch.log, "utf8");
  assert.doesNotMatch(raw, /^blocked:/m);
  assert.match(raw, /^log --since=/m);
  return raw.trimEnd().split("\n").map((line) => line.split("|"));
}

const refs = (dir) => [git(dir, ["rev-parse", "HEAD"]), git(dir, ["show-ref"])];

test("AC-1178-4: WHEN retro runs in a linked worktree THEN Git only reads local data and leaves refs and hooks alone", unixOnly, () => {
  const dir = repo();
  commit(dir, IN, "local");
  trackHead(dir);
  git(dir, ["config", "remote.origin.url", "https://github.com/retro-owner/fixture.git"]);
  const linked = join(tmp("onrails retro linked "), "linked checkout");
  git(dir, ["worktree", "add", "-q", "--detach", linked]);
  const hooks = join(dir, "fixture-hooks");
  mkdirSync(hooks);
  const marker = join(hooks, "ran");
  for (const name of ["reference-transaction", "post-checkout"]) fake(hooks, name, '#!/bin/sh\necho ran > "$RETRO_HOOK_MARKER"\n');
  git(dir, ["config", "core.hooksPath", hooks]);

  const before = refs(linked);
  const watch = watchGit();
  const out = run(linked, pullList(linked, [1, IN]), { bins: watch.bins, env: { ...watch.env, RETRO_HOOK_MARKER: marker } });
  assert.ok(gitCalls(watch).some(([args]) => args === "remote get-url origin"));
  assert.match(out.stdout, /#1 Owner's change 1/);
  assert.match(out.stdout, /^commits: 1 \[git log\]$/m);
  assert.doesNotMatch(out.stderr, LOCAL_WARNING);
  assert.deepEqual(refs(linked), before);
  assert.equal(existsSync(marker), false);
});

test("Completeness warning lists each metric that is zero when the window has merges", async (t) => {
  for (const [commits, reviews, missing] of [[false, true, "commits"], [true, false, "reviews"], [false, false, "commits and zero reviews"]]) {
    await t.test(`zero ${missing}`, () => {
      const dir = repo();
      commit(dir, commits ? IN : BEFORE, "local");
      trackHead(dir);
      review(dir, 1, reviews ? IN : BEFORE);
      const args = pullList(dir, [1, IN]);
      const out = run(dir, args);
      const report = json(dir, args);
      assert.equal(report.commits.length, Number(commits));
      assert.equal(report.insights.reviews.total, Number(reviews));
      assert.equal(out.stderr.trim(), `warning: merges in window with zero ${missing}`);
      assert.deepEqual(report.warnings, [out.stderr.trim()]);
      assert.equal(report.recordsNotLanded, 0, "an earlier landed review still covers the merge");
    });
  }
  await t.test("no merges needs no completeness warning", () => {
    const dir = repo();
    commit(dir, BEFORE, "old local");
    trackHead(dir);
    assert.equal(run(dir).stderr, "");
  });
});

test("Git environment selects a different checkout and reaches Git unchanged", unixOnly, () => {
  const cwd = repo();
  commit(cwd, IN, "the cwd commit");
  const dir = repo();
  const local = commit(dir, IN, "the intended commit");
  const watch = watchGit();
  const gitDir = join(dir, ".git");
  const report = json(dir, [], { cwd, bins: watch.bins, env: { ...watch.env, GIT_DIR: gitDir, GIT_WORK_TREE: dir } });
  assert.deepEqual(shas(report), [local]);
  for (const [, actualDir, actualTree] of gitCalls(watch)) assert.deepEqual([actualDir, actualTree], [gitDir, dir]);
});

test("Git tags with a tracking branch's abbreviated name are ignored", () => {
  const dir = repo();
  const local = commit(dir, START, "local");
  commit(dir, IN, "tagged commit");
  git(dir, ["tag", "origin/main"]);
  git(dir, ["reset", "--hard", "-q", local]);
  assert.deepEqual(shas(json(dir)), [local]);
  assert.match(run(dir).stderr, /^warning: no origin tracking ref[^\n]+\n$/);
});

test("npm, Corepack and prefix settings leave retro output and tool use alone", unixOnly, () => {
  const dir = repo();
  commit(dir, IN, "local");
  trackHead(dir);
  const ordinary = run(dir);
  const watch = watchGit();
  const managers = join(watch.bin, "managers");
  for (const name of ["npm", "npx", "corepack", "pnpm"]) fake(watch.bin, name, '#!/bin/sh\necho "$0" >> "$RETRO_MANAGERS"\nexit 1\n');
  const out = run(dir, [], { bins: watch.bins, env: {
    ...watch.env, RETRO_MANAGERS: managers, npm_config_prefix: join(watch.bin, "prefix"), COREPACK_HOME: join(watch.bin, "corepack-cache"),
  } });
  gitCalls(watch);
  assert.equal(existsSync(managers), false);
  assert.deepEqual([out.stdout, out.stderr], [ordinary.stdout, ordinary.stderr]);
});

test("Timing preserves inclusive start and exclusive end for commits, merges and reviews", () => {
  const dir = repo();
  commit(dir, BEFORE, "before");
  const start = commit(dir, START, "start");
  const end = commit(dir, END, "end");
  commit(dir, AFTER, "after");
  trackHead(dir);
  git(dir, ["reset", "--hard", "-q", end]);
  for (const [number, at] of [[1, BEFORE], [2, START], [3, END]]) review(dir, number, at);
  const args = pullList(dir, [1, BEFORE], [2, START], [3, END]);
  const report = json(dir, args);
  assert.deepEqual(shas(report), [start]);
  assert.deepEqual(report.pulls.merged.map(({ number }) => number), [2]);
  assert.equal(report.insights.reviews.total, 1);

  const quietArgs = ["--since", "2026-11-29T00:30:00Z", "--until", AFTER];
  assert.match(run(dir, quietArgs).stdout, /^nothing to retro: [^\n]+\n$/);
  assert.equal(json(dir, quietArgs).quiet, true);
});

test("Step 2 fetches origin before running retro and passes --fetch-failed on failure", () => {
  const step = readFileSync(join(SKILL, "SKILL.md"), "utf8").split(/^2\. \*\*Gather/m)[1].split(/^3\. /m)[0];
  const fetch = step.indexOf("`git fetch origin`");
  assert.ok(fetch >= 0 && fetch < step.indexOf("retro-gather.mjs"));
  assert.match(step, /fails[^\n]+--fetch-failed/);
});
