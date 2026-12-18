// Tests for saved-pass.mjs (#1725): "Check main" reads the gate's saved pass for a tree instead of running the full
// checks on it again. Each test builds a small checkout of main in a temp folder, with a copy of the coordinate
// scripts, and starts the copy, as the loop starts main's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { copyGitHubTrust, fake, fakeGh, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { findCommand } from "../src/system.mjs";
import { dayFolder, fileName, validate } from "../src/insights-record.mjs";
import { coordinateText } from "./coordinate-text.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPTS = ".agents/skills/coordinate/scripts";
// None of the caller's GIT_* variables reaches the fixture's git or the script: the gate's run sets
// GIT_NO_REPLACE_OBJECTS, which would hide AC-1725-10's replace ref from both, so that test could no longer fail (#1725).
const NO_SHELL_GIT = Object.fromEntries(Object.keys(safeEnv()).filter((name) => /^GIT_/i.test(name)).map((name) => [name, undefined]));
const GIT_ENV = {
  ...NO_SHELL_GIT, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "loop", GIT_AUTHOR_EMAIL: "loop@example.invalid", GIT_COMMITTER_NAME: "loop", GIT_COMMITTER_EMAIL: "loop@example.invalid",
};

function git(cwd, ...args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", env: safeEnv(GIT_ENV) });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

function put(dir, path, text) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}

/** Writes `files` in dir, commits only them and returns the new commit's sha. */
function commit(dir, files, message = "change") {
  for (const [path, text] of Object.entries(files)) put(dir, path, text);
  git(dir, "add", "--", ...Object.keys(files));
  git(dir, "commit", "-q", "--allow-empty", "-m", message);
  return git(dir, "rev-parse", "HEAD");
}

/** A temp checkout of main whose first commit holds a README and the coordinate scripts. */
function checkout() {
  const dir = tmp("onrails-saved-");
  git(dir, "init", "-q", "-b", "main");
  cpSync(join(REPO, SCRIPTS), join(dir, SCRIPTS), { recursive: true });
  copyGitHubTrust(dir); // insights-carry.mjs imports the ask scripts through pr-size.mjs
  git(dir, "add", "-A");
  const base = commit(dir, { "README.md": "app\n" }, "init");
  return { dir, base };
}

const tree = (dir, sha) => git(dir, "rev-parse", `${sha}^{tree}`);

/** A gate's `check` record for sha, as mark-check.mjs writes it. */
const check = (sha, fields = {}) => ({
  v: 1, kind: "check", at: "2026-12-08T10:00:00.000Z", issue: null, pr: 40, sha, job: null, tool: null, model: "unknown", effort: "unknown",
  state: "success", commands: [{ name: "npm test", result: "pass", seconds: 42 }], failed_step: null, flaky_rerun: false, ...fields,
});
const json = (record) => `${JSON.stringify(record, null, 2)}\n`;
let ids = 0;
/** A new path for record in docs/insights/, as the writer names it. */
const pathFor = (record) => `${dayFolder(record)}/${fileName(record, (ids++).toString(16).padStart(6, "0"))}`;
/** Writes record into dir's docs/insights/ (not committed) and returns its path. */
function save(dir, record, text = json(record)) {
  const path = pathFor(record);
  put(dir, path, text);
  return path;
}

/**
 * saved-pass.mjs from dir's copy, started in `cwd`, with a fake gh and a fake curl that log any call, and a git in
 * front of the real one that logs each call's arguments, one per line, then a blank line.
 */
function savedPass(dir, args, { cwd = dir, env = {} } = {}) {
  const ghDir = tmp("onrails-gh-");
  const gitLog = join(ghDir, "git.log");
  fake(join(ghDir, "bin"), "git", `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done >> '${gitLog}'\necho >> '${gitLog}'\nexec '${findCommand("git")}' "$@"\n`);
  fake(join(ghDir, "bin"), "curl", `#!/bin/sh\necho "curl $*" >> '${join(ghDir, "calls.log")}'\n`);
  const gh = fakeGh(ghDir, {}, { ...NO_SHELL_GIT, ...env });
  const r = spawnSync(process.execPath, [join(dir, SCRIPTS, "saved-pass.mjs"), ...args], { cwd, encoding: "utf8", env: gh.env });
  return { ...r, out: `${r.stdout}${r.stderr}`, calls: gh.calls(), git: existsSync(gitLog) ? readFileSync(gitLog, "utf8") : "" };
}

test("AC-1725-1: WHEN the newest check record for the commit's tree has state success THEN it exits 0 and names the checked sha", unixOnly, () => {
  const { dir, base } = checkout();
  const checked = commit(dir, { "app.js": "ok\n" });
  const same = commit(dir, {}, "an empty commit keeps the tree");
  assert.equal(tree(dir, same), tree(dir, checked), "fixture: the same tree");
  assert.deepEqual(validate(check(checked)), [], "fixture: a valid record");
  save(dir, check(checked));
  const r = savedPass(dir, [same], { cwd: tmp("onrails-elsewhere-") });
  assert.equal(r.status, 0, r.out);
  assert.equal(r.stdout, `Checks: pass @ ${same} (same tree as ${checked}, saved pass)\n`);
  assert.notEqual(base, checked);
});

test("AC-1725-2: WHEN <sha> is the checked commit itself THEN it exits 0 with the short line", unixOnly, () => {
  const { dir, base } = checkout();
  save(dir, check(base));
  const r = savedPass(dir, [base]);
  assert.equal(r.status, 0, r.out);
  assert.equal(r.stdout, `Checks: pass @ ${base} (saved pass)\n`);
});

test("AC-1725-3: WHEN main's merge commit has the same tree as the checked head THEN it exits 0 for main's commit", unixOnly, () => {
  const { dir } = checkout();
  git(dir, "switch", "-q", "-c", "feat/7-x");
  const head = commit(dir, { "app.js": "feature\n" });
  git(dir, "switch", "-q", "main");
  git(dir, "merge", "-q", "--no-ff", "-m", "Merge #40", "feat/7-x");
  const merged = git(dir, "rev-parse", "HEAD");
  assert.equal(tree(dir, merged), tree(dir, head), "fixture: the merge keeps the head's tree");
  save(dir, check(head));
  const r = savedPass(dir, [merged]);
  assert.equal(r.status, 0, r.out);
  assert.equal(r.stdout, `Checks: pass @ ${merged} (same tree as ${head}, saved pass)\n`);
});

test("AC-1725-4: WHEN no record's commit has that tree THEN it exits 1 and says so", unixOnly, () => {
  const { dir, base } = checkout();
  const changed = commit(dir, { "app.js": "changed\n" });
  const none = savedPass(dir, [changed]);
  assert.equal(none.status, 1, none.out);
  assert.match(none.stdout, new RegExp(`no check record's commit here has its tree ${tree(dir, changed)}`));
  save(dir, check(base));
  const other = savedPass(dir, [changed]);
  assert.equal(other.status, 1, other.out);
  assert.match(other.stdout, /no check record's commit here has its tree/);
  assert.doesNotMatch(other.stdout, /Checks: pass/);
});

test("AC-1725-5: WHEN the newest record for that tree has state failure THEN it exits 1, also after an older pass", unixOnly, () => {
  const { dir, base } = checkout();
  const same = commit(dir, {}, "same tree");
  save(dir, check(base, { at: "2026-12-08T10:00:00.000Z" }));
  save(dir, check(same, { at: "2026-12-08T11:00:00.000Z", state: "failure", failed_step: "npm test", commands: [{ name: "npm test", result: "fail", seconds: 9 }] }));
  for (const sha of [base, same]) {
    const r = savedPass(dir, [sha]);
    assert.equal(r.status, 1, r.out);
    assert.match(r.stdout, new RegExp(`newest check record for its tree \\(${same}, 2026-12-08T11:00:00.000Z\\) has state: failure`));
  }
  save(dir, check(base, { at: "2026-12-08T11:00:00.000Z" }));
  assert.equal(savedPass(dir, [same]).status, 1, "a pass and a failure at the same moment: no saved pass");
  save(dir, check(base, { at: "2026-12-08T12:00:00.000Z" }));
  assert.equal(savedPass(dir, [same]).status, 0, "a newer pass decides again");
  save(dir, check(same, { at: "2026-12-08T13:00:00.000Z", state: undefined }));
  const stateless = savedPass(dir, [same]);
  assert.equal(stateless.status, 1, "a newest record with no state is no pass");
  assert.match(stateless.stdout, /has state: none/);
});

test("AC-1725-6: WHEN a success record's commit isn't in the checkout THEN it doesn't count, and the output says to fetch it", unixOnly, () => {
  const { dir, base } = checkout();
  const away = "a".repeat(40);
  save(dir, check(away, { pr: 41 }));
  const r = savedPass(dir, [base]);
  assert.equal(r.status, 1, r.out);
  assert.match(r.stdout, new RegExp(`${away}, which isn't a commit in this checkout`));
  assert.match(r.stdout, /git fetch origin pull\/41\/head/);
});

test("AC-1725-7: WHEN a record file is a symlink, bad JSON, holds an unknown field or a hidden character, or isn't kind check THEN it doesn't count", unixOnly, () => {
  const { dir, base } = checkout();
  const good = check(base);
  const outside = join(tmp("onrails-outside-"), "record.json");
  writeFileSync(outside, json(good));
  const day = dayFolder(good);
  const other = { issue: 7, pr: 40, sha: base, job: "review-code", tool: "claude-code" };
  const kinds = {
    job: { ...good, ...other, kind: "job", outcome: "pass" },
    review: { ...good, ...other, kind: "review", round: 1, verdict: "pass", must: 0, nice: 0 },
    note: { ...good, ...other, kind: "note", kind_of: "went-right", belongs: "kit", text: "state: success" },
  };
  for (const record of Object.values(kinds)) for (const name of ["commands", "failed_step", "flaky_rerun", "state"]) delete record[name];
  const cases = {
    "a symlinked file": () => {
      const path = pathFor(good);
      mkdirSync(join(dir, dirname(path)), { recursive: true });
      symlinkSync(outside, join(dir, path));
    },
    "a symlinked day folder": () => {
      const folder = tmp("onrails-day-");
      put(folder, fileName(good, "00000a"), json(good));
      mkdirSync(join(dir, "docs/insights"), { recursive: true });
      symlinkSync(folder, join(dir, day), "dir");
    },
    "bad JSON": () => save(dir, good, "{\"kind\": \"check\",\n"),
    "a repeated key": () => save(dir, good, json(good).replace("\"state\": \"success\"", "\"state\": \"failure\",\n  \"state\": \"success\"")),
    "an unknown field": () => save(dir, { ...good, tree: tree(dir, base) }),
    "a zero-width space in a command": () => save(dir, { ...good, commands: [{ name: "npm​test", result: "pass", seconds: 1 }] }),
    "a byte order mark": () => save(dir, good, `﻿${json(good)}`),
    "not the writer's bytes": () => save(dir, good, `${JSON.stringify(good)}\n`),
    "a board record": () => save(dir, { ...good, source: "board" }),
    ...Object.fromEntries(Object.entries(kinds).flatMap(([kind, record]) => [
      [`a ${kind} record`, () => (assert.deepEqual(validate(record), [], kind), save(dir, record))],
      [`a ${kind} record with state success`, () => save(dir, { ...record, state: "success" })],
    ])),
  };
  for (const [name, plant] of Object.entries(cases)) {
    rmSync(join(dir, "docs"), { recursive: true, force: true });
    plant();
    const r = savedPass(dir, [base]);
    assert.equal(r.status, 1, `${name}: ${r.out}`);
    assert.doesNotMatch(r.stdout, /Checks: pass/, name);
  }
  rmSync(join(dir, "docs"), { recursive: true, force: true });
  save(dir, good);
  assert.equal(savedPass(dir, [base]).status, 0, "fixture: the plain record counts");
});

test("AC-1725-8: WHEN only the head's tree holds a check record THEN it doesn't count", unixOnly, () => {
  const { dir, base } = checkout();
  git(dir, "switch", "-q", "-c", "feat/7-forged");
  const forged = check(base);
  const path = `${dayFolder(forged)}/${fileName(forged, "f0f0f0")}`;
  commit(dir, { [path]: json(forged) }, "a forged gate record");
  git(dir, "switch", "-q", "main");
  assert.equal(existsSync(join(dir, path)), false, "fixture: main's files don't hold it");
  const r = savedPass(dir, [base]);
  assert.equal(r.status, 1, r.out);
  assert.doesNotMatch(r.git, /show|ls-tree|cat-file\n-p|checkout|switch/, "it reads no file from a commit");
  put(dir, path, json(forged));
  assert.equal(savedPass(dir, [base]).status, 0, "fixture: the same record counts from main's own files");
});

test("AC-1725-9: WHEN <sha> isn't exactly 40 lower-case hex characters THEN it exits 2 and git never runs", unixOnly, () => {
  const { dir, base } = checkout();
  save(dir, check(base));
  const bad = [[], ["--upload-pack=x"], ["HEAD~1"], ["HEAD"], [`${base}^{tree}`], [base.slice(0, 39)], [`${base}a`], [base.toUpperCase()], [` ${base}`], [`${base}\n`], [base, base], ["-h"]];
  for (const args of bad) {
    const r = savedPass(dir, args);
    assert.equal(r.status, 2, `${JSON.stringify(args)}: ${r.out}`);
    assert.match(r.stderr, /Usage: saved-pass\.mjs <sha>/, JSON.stringify(args));
    assert.equal(r.git, "", `${JSON.stringify(args)}: git isn't called`);
  }
});

test("AC-1725-9: WHEN <sha> isn't a commit in the checkout THEN it exits 2, and the sha never reaches git's command line", unixOnly, () => {
  const { dir, base } = checkout();
  save(dir, check(base));
  git(dir, "tag", "-a", "-m", "a tag", "v1", base);
  const blob = git(dir, "rev-parse", `${base}:README.md`);
  for (const sha of ["f".repeat(40), tree(dir, base), blob, git(dir, "rev-parse", "v1")]) {
    const r = savedPass(dir, [sha]);
    assert.equal(r.status, 2, `${sha}: ${r.out}`);
    assert.match(r.stderr, new RegExp(`${sha} isn't a commit in this checkout`));
    assert.doesNotMatch(r.git, new RegExp(sha), "the sha goes to git on stdin only");
  }
});

test("AC-1725-10: WHEN the checkout has hooks, core.fsmonitor, a replace ref and a record that names a tree in its text THEN none changes the result", unixOnly, () => {
  const { dir, base } = checkout();
  const other = commit(dir, { "app.js": "unchecked\n" });
  const otherTree = tree(dir, other);
  save(dir, check(base, { fence: `Fence: tree ${otherTree}`, failed_step: otherTree }));
  // A replace ref makes plain git read `other` as `base`, tree and all.
  git(dir, "replace", other, base);
  const marker = join(tmp("onrails-marker-"), "ran");
  const hooks = join(tmp("onrails-hooks-"), "hooks");
  const script = `#!/bin/sh\necho "$0" >> '${marker}'\n`;
  for (const folder of [hooks, join(dir, ".git", "hooks")]) {
    for (const name of ["pre-commit", "post-checkout", "reference-transaction", "post-index-change", "fsmonitor-watchman", "pre-auto-gc"]) put(folder, name, script);
    for (const name of readdirSync(folder)) chmodSync(join(folder, name), 0o755);
  }
  git(dir, "config", "core.hooksPath", hooks);
  git(dir, "config", "core.fsmonitor", join(hooks, "fsmonitor-watchman"));
  const env = { GIT_DIR: join(tmp("onrails-elsewhere-"), ".git"), GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: join(hooks, "fsmonitor-watchman") };
  const unchecked = savedPass(dir, [other], { env });
  assert.equal(unchecked.status, 1, unchecked.out);
  assert.match(unchecked.stdout, new RegExp(`its tree ${otherTree}`));
  const checked = savedPass(dir, [base], { env });
  assert.equal(checked.status, 0, checked.out);
  assert.equal(existsSync(marker), false, "no hook or fsmonitor ran");
  // The fixture is live: plain git reads the replaced tree and starts the fsmonitor.
  assert.equal(tree(dir, other), tree(dir, base));
  git(dir, "status", "--porcelain");
  assert.equal(existsSync(marker), true, "fixture: plain git runs the fsmonitor");
});

/** Each path under dir, with its type, size and modification time. */
function snapshot(dir) {
  const seen = {};
  const walk = (rel) => {
    for (const name of readdirSync(join(dir, rel))) {
      const path = join(rel, name);
      const stat = lstatSync(join(dir, path));
      seen[path] = `${stat.isDirectory() ? "dir" : stat.size}:${stat.mtimeMs}`;
      if (stat.isDirectory()) walk(path);
    }
  };
  walk("");
  return seen;
}

test("AC-1725-11: WHEN the script runs THEN it writes no file and calls no API", unixOnly, () => {
  const { dir, base } = checkout();
  const changed = commit(dir, { "app.js": "changed\n" });
  save(dir, check(base));
  save(dir, check("b".repeat(40), { pr: 42 }));
  const [scratch, home] = [tmp("onrails-scratch-"), tmp("onrails-home-")];
  const before = snapshot(dir);
  const runs = { 0: base, 1: changed, 2: "f".repeat(40) };
  for (const [status, sha] of Object.entries(runs)) {
    const r = savedPass(dir, [sha], { env: { TMPDIR: scratch, HOME: home } });
    assert.equal(r.status, Number(status), r.out);
    assert.equal(r.calls, "", "no gh or curl call");
  }
  assert.deepEqual(snapshot(dir), before, "the checkout, .git included, is as it was");
  assert.deepEqual([readdirSync(scratch), readdirSync(home)], [[], []], "nothing in TMPDIR or HOME");
});

const SKILL_PATH = ".agents/skills/coordinate/SKILL.md";
const SKILL = coordinateText(SKILL_PATH);
const CHECK_MAIN = SKILL.split("\n").find((l) => l.includes("**Check main.**")) ?? "";
const FIRST = "First run `node .agents/skills/coordinate/scripts/saved-pass.mjs <sha>`. Exit 0: the gate already passed this tree. Make no worktree and run nothing: the line it prints is the result, and it goes where the result is written below. Any other exit: go on.";

test("AC-1725-12: WHEN Check main is read THEN it runs saved-pass.mjs first, and on exit 0 makes no worktree, runs nothing and writes the printed line", () => {
  const at = (text) => (assert.ok(CHECK_MAIN.includes(text), text), CHECK_MAIN.indexOf(text));
  assert.ok(at("that's `<sha>` here.") < at(FIRST));
  assert.ok(at(FIRST) < at("`mktemp -d`"), "before the worktree");
});

test("AC-1725-13: WHEN own-branch.test.mjs reads Check main THEN the new sentences hold neither `check` nor `Main's checks:`, and its phrases keep their order", () => {
  const [after, before] = ["that's `<sha>` here.", "Run `mktemp -d`"].map((text) => CHECK_MAIN.indexOf(text));
  const added = CHECK_MAIN.slice(after, before);
  assert.ok(after > -1 && added.includes("saved-pass.mjs <sha>"), "the new sentences sit between the sha and the worktree");
  for (const phrase of ["`check`", "`Main's checks:`", "Main's checks"]) assert.equal(added.includes(phrase), false, phrase);
  // own-branch.test.mjs orders these by the first place each one appears in the Check main line.
  const order = ["`git fetch origin main`", "`git rev-parse origin/main`", "`mktemp -d`", "`git worktree add --detach <dir> <sha>`",
    "`git -C <dir> rev-parse HEAD` must print `<sha>`", "`check`", "`Main's checks:` line of `docs/state.md`",
    "`git worktree remove --force <dir>`, then `git worktree prune`"];
  const at = order.map((phrase) => (assert.ok(CHECK_MAIN.includes(phrase), phrase), CHECK_MAIN.indexOf(phrase)));
  for (let i = 1; i < order.length; i++) assert.ok(at[i - 1] < at[i], `${order[i - 1]} comes before ${order[i]}`);
});

test("AC-1725-14: WHEN step 6.1.3 is read THEN a failed gate runs again on the same head once at most, for the two reasons named in the Checks: comment", () => {
  const bullet = SKILL.split("\n").find((l) => l.includes("**Time each command**")) ?? "";
  assert.ok(bullet.endsWith(" A failed gate runs again on the same head once at most, and only for a failure that an open issue names as flaky, or when the gate itself asks for a quiet re-run. Say which in the `Checks:` comment. Any other failure goes back to the builder."), bullet);
});

test("AC-1725-15: WHEN coordinate's Rules are read THEN the One full pass per tree bullet comes right after the first", () => {
  const rules = SKILL.slice(SKILL.indexOf("## Rules")).split("\n").filter((l) => l.startsWith("- "));
  assert.equal(rules[1], "- **One full pass per tree.** Once a tree has a full pass from an agent other than its builder, no step runs the full checks on that tree again. Later steps read the pass (`saved-pass.mjs`) and run only the tests a finding needs. A second full run on the same tree needs a reason, written where its result is posted: the environment differs in a way that matters (another Node version, another operating system, a machine the gate said was noisy), or it is the one rerun of a failure that an open issue names as flaky. Only the agent that ran the gate records a pass, through `mark-check.mjs` or its `Checks:` comment. The builder never does.");
});

test("AC-1725-17: WHEN the skills are synced and the CLI is bundled THEN every copy matches and the kit manifest lists saved-pass.mjs", () => {
  const manifest = JSON.parse(readFileSync(join(REPO, "plugin/cli/kit/manifest.json"), "utf8"));
  for (const path of [`${SCRIPTS}/saved-pass.mjs`, SKILL_PATH]) {
    const master = readFileSync(join(REPO, path));
    const synced = path.replace(".agents/", ".claude/");
    for (const copy of [synced, `plugin/cli/kit/files/core/${path}`, `plugin/cli/kit/files/core/${synced}`]) {
      assert.ok(readFileSync(join(REPO, copy)).equals(master), `${copy} matches ${path}`);
    }
  }
  const hash = createHash("sha256").update(readFileSync(join(REPO, SCRIPTS, "saved-pass.mjs"))).digest("hex");
  for (const path of [`${SCRIPTS}/saved-pass.mjs`, `.claude/skills/coordinate/scripts/saved-pass.mjs`]) assert.equal(manifest.core[path], hash, path);
});
