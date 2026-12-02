import assert from "node:assert/strict";
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { fake, put, safeEnv, tmp } from "./helpers.mjs";
import { readAcs as baseReadAcs } from "./fixtures/issue-readiness-main-reader.mjs";
import { readAcs } from "../../.agents/skills/issues/scripts/check-gate-acs.mjs";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const scripts = join(repo, ".agents/skills/issues/scripts");
const readiness = join(scripts, "check-issue-readiness.mjs");
const gate = join(scripts, "check-gate-acs.mjs");
const baseline = process.env.ONRAILS_1201_BASE_READINESS ?? fileURLToPath(new URL("fixtures/issue-readiness-main.mjs", import.meta.url));
const fields = "Callers rely on: The list opens.\nBoundary: An empty list.\nReproduce: reproduces anywhere\n\n";
const refusing = "- AC-1201-1: WHEN the blocked flag is passed THEN the input is refused.";
const catchAll = "- AC-1201-2: WHEN any other flag is passed THEN it is refused.";
const negative = "- AC-1201-2: WHEN no items load THEN the list stays empty. (auto, negative)";
const scope = "## Out of scope\n\n- Editing items.\n";
const complete = fields + negative + "\n\n" + scope;
const success = "1 issue read. No AC refuses an input without an AC for every other input.\n";
const failure = "#1201: AC-1201-1 refuses an input and no AC says what happens to every other input. Add \`AC-<issue>-<n>: WHEN the input is not on the allowed list THEN it is refused\`.\n";
const result = (status, stdout = "", stderr = "") => ({ status, stdout, stderr });

function runner() {
  const dir = tmp();
  const [inputPath, outPath, errPath] = ["in", "out", "err"].map((name) => join(dir, name));
  return (command, args, { input = "", cwd = dir, env = safeEnv() } = {}) => {
    writeFileSync(inputPath, input);
    const stdio = [openSync(inputPath, "r"), openSync(outPath, "w"), openSync(errPath, "w")];
    try {
      const child = spawnSync(command, args, { cwd, env, stdio, timeout: 5000 });
      assert.ifError(child.error);
      return result(child.status, readFileSync(outPath, "utf8"), readFileSync(errPath, "utf8"));
    } finally {
      stdio.forEach(closeSync);
    }
  };
}

test("AC-1201-5: default readiness preserves base status and diagnostics across file and stdin input", () => {
  const run = runner();
  const path = join(tmp(), "issue body.md");
  for (const body of [complete, fields + scope, negative, "", complete.replace("Boundary:", "> Boundary:"),
    complete.replace("## Out of scope", "## Out-of-scope:"), complete.replace("(auto, negative)", "(agent, negative, manual)")]) {
    writeFileSync(path, body);
    for (const args of [[path], ["-"], []]) {
      const base = run(process.execPath, [baseline, ...args], { input: body });
      const head = run(process.execPath, [readiness, ...args], { input: body });
      const [diagnostics, warning] = head.stderr.split(/^Warning: /m);
      assert.deepEqual({ ...head, stderr: diagnostics }, base);
      if (warning !== undefined) assert.match(warning, /^[^\n]+\.\n$/);
    }
  }
  const help = run(process.execPath, [readiness, "--help"]);
  assert.deepEqual({ ...help, stdout: help.stdout.replace(" [--strict]", "") },
    run(process.execPath, [baseline, "--help"]));
  const badArgs = run(process.execPath, [readiness, path, "extra"]);
  assert.deepEqual({ ...badArgs, stderr: badArgs.stderr.replace(" [--strict]", "") },
    run(process.execPath, [baseline, path, "extra"]));
  const absent = [join(tmp(), "absent.md")];
  assert.deepEqual(run(process.execPath, [readiness, ...absent]), run(process.execPath, [baseline, ...absent]));
});

function compareGateCases(cases) {
  const run = runner();
  const cwd = tmp();
  const env = safeEnv({ HOME: cwd, USERPROFILE: cwd, ONRAILS_TRUSTED_ACCOUNTS: "fixture-owner" });
  mkdirSync(join(cwd, ".onrails"));
  const path = join(cwd, "1201-case.md");
  for (const [body, status, expected] of cases) {
    assert.deepEqual(readAcs(body), expected ?? baseReadAcs(body), body);
    writeFileSync(path, body);
    const wanted = result(status, status === 0 ? success : failure);
    assert.deepEqual(run(process.execPath, [gate, path], { cwd, env }), wanted, body);
    const record = { number: 1201, author: { login: "fixture-owner", type: "User" }, editor: null, lastEditedAt: null, body };
    assert.deepEqual(run(process.execPath, [gate, "--github"], { cwd, env, input: JSON.stringify([record]) }), wanted, body);
  }
}

const pair = (line) => refusing + "\n" + line;

test("Gate compatibility preserves prefix and post-ID tags, ordinary suffixes, prose and scope", () => {
  compareGateCases([
    [pair(catchAll.replace("AC-1201-2", "\`agent\` AC-1201-2")), 1],
    [pair(catchAll.replace("AC-1201-2", "AC-1201-2 (agent)")), 1],
    [pair(catchAll.replace("AC-1201-2", "\`auto\` AC-1201-2")), 0],
    [pair(catchAll.replace("AC-1201-2", "AC-1201-2 (auto)")), 0],
    [pair(catchAll + " (auto)"), 0],
    [pair(catchAll + " (agent)"), 0],
    [pair(catchAll + " (optional context)"), 0],
    [pair(catchAll + " (agent, negative)\n  The result is logged."), 0],
    [pair("## Out of scope\n" + catchAll), 1],
    [pair("## Not in scope\n" + catchAll), 1],
    [pair("## Non-goals\n" + catchAll), 1],
    [pair("## Out-of-scope:\n" + catchAll), 0],
  ]);
});

test("Review corners: the gate preserves main's result for WHEN mentions and unsupported suffixes", () => {
  compareGateCases([
    [pair(catchAll.replace(" THEN", " (agent) THEN")), 0],
    [pair(catchAll.replace(" THEN", " (agent)\n  THEN")), 0],
    [pair(catchAll + " (agent, negative, manual)"), 0],
    [pair(catchAll + " (agent,\n  negative)"), 0],
  ]);
});

test("AC-1201-1: the gate preserves explicit agent checks with a conflicting negative suffix", () => {
  compareGateCases([
    [pair(catchAll.replace("AC-1201-2", "`agent` AC-1201-2") + " (auto, negative)"), 1],
    [pair(catchAll.replace("AC-1201-2", "AC-1201-2 (agent)") + " (auto, negative)"), 1],
  ]);
});

test("AC-1201-1: the gate ignores tag lists assembled by removing HTML comments", () => {
  compareGateCases([
    [pair(catchAll + " (agent,<!--\n--> negative)"), 0],
    [pair(catchAll + " (agent,<!-- inline --> negative)"), 0],
    [pair(catchAll + " (agent, negative) <!-- trailing -->"), 0],
  ]);
});

test("Gate compatibility preserves main's lone carriage return at EOF after a comment", () => {
  compareGateCases([["<!-- note -->\n" + pair(catchAll + " (auto)\r"), 1]]);
});

test("Gate compatibility preserves main's unclosed comment holding a negative tag at EOF", () => {
  compareGateCases([[pair(catchAll + " <!-- (agent, negative)"), 0]]);
});

test("The gate reads a negative suffix after a comment marker quoted in prose", () => {
  const body = "The literal `<!--` starts a comment.\n\n" + pair(catchAll + " (agent, negative)");
  const expected = baseReadAcs(body);
  expected[1].tag = "agent";
  compareGateCases([[body, 1, expected]]);
});

for (const tag of ["auto", "agent"]) {
  test("Review corners: the gate classifies a canonical negative suffix as " + tag, () => {
    const cases = [" ", "\n  "].map((separator) => {
      const body = pair(catchAll + separator + "(" + tag + ", negative)");
      const expected = baseReadAcs(body);
      expected[1].tag = tag;
      return [body, tag === "agent" ? 1 : 0, expected];
    });
    compareGateCases(cases);
  });
}

function launchers() {
  const dir = tmp();
  const log = join(dir, "launcher.log");
  for (const name of ["git", "npm", "corepack", "pnpm"]) {
    fake(dir, name, '#!/usr/bin/env node\nrequire("node:fs").appendFileSync(process.env.FIXTURE_LAUNCH_LOG, process.argv[1]);\nprocess.exit(1);\n');
    put(dir, name + ".cmd", '@echo %~nx0>>"%FIXTURE_LAUNCH_LOG%"\r\n@exit /b 1\r\n');
  }
  return { dir, log };
}

test("OS and shims: Unicode, spaces and CRLF preserve the file-mode verdict", () => {
  const run = runner();
  const cwd = tmp();
  const simple = join(cwd, "1201-simple.md");
  const unicode = join(cwd, "1201-issue résumé 雪.md");
  const { dir, log } = launchers();
  const env = safeEnv({ FIXTURE_LAUNCH_LOG: log }, { bins: [dir] });
  writeFileSync(simple, complete);
  writeFileSync(unicode, complete.replaceAll("\n", "\r\n"));
  for (const checker of [readiness, gate]) {
    const direct = run(process.execPath, [checker, simple], { cwd });
    assert.equal(direct.status, 0);
    assert.deepEqual(run(process.execPath, [checker, unicode], { cwd, env }), direct);
    if (process.platform !== "win32") {
      const link = join(cwd, checker === gate ? "gate-link.mjs" : "readiness-link.mjs");
      symlinkSync(checker, link);
      assert.deepEqual(run(process.execPath, [link, unicode], { cwd, env }), direct);
    }
  }
  assert.equal(existsSync(log), false);
});

test("Environment and package managers: file mode ignores caller cwd, trust settings and launcher pins", () => {
  const run = runner();
  const cwd = tmp();
  const file = join(cwd, "1201-case.md");
  const { dir, log } = launchers();
  put(cwd, "package.json", '{"packageManager":"pnpm@10.12.1"}\n');
  writeFileSync(file, complete);
  const env = safeEnv({ FIXTURE_LAUNCH_LOG: log, ONRAILS_TRUSTED_ACCOUNTS: "fixture-owner" }, { bins: [dir] });
  for (const checker of [readiness, gate]) {
    const clean = run(process.execPath, [checker, file]);
    assert.equal(clean.status, 0);
    assert.deepEqual(run(process.execPath, [checker, "1201-case.md"], { cwd, env }), clean);
  }
  assert.equal(existsSync(log), false);
});

test("Package managers: the npm and plugin bundles run both mirrors with their relative imports", () => {
  const run = runner();
  const path = join(tmp(), "1201-case.md");
  writeFileSync(path, complete);
  const bundleRoot = tmp("onrails-bundle-");
  // Stage the bundler's core inputs so a clean checkout can run this test without writing to its own kits.
  for (const input of [
    "AGENTS.md", "CLAUDE.md", "NOTICE", ".agents/skills", ".claude/skills", ".claude/settings.json",
    ".claude/hooks", ".codex/config.toml", ".codex/hooks.json", ".codex/rules", ".github/ISSUE_TEMPLATE/slice.md",
    "cli/bin/cli.mjs", "cli/src", "cli/LICENSE", "cli/package.json", "cli/scripts/bundle.mjs",
  ]) {
    cpSync(join(repo, input), join(bundleRoot, input), { recursive: true });
  }
  mkdirSync(join(bundleRoot, "stacks"));
  const built = run(process.execPath, [join(bundleRoot, "cli/scripts/bundle.mjs")]);
  assert.equal(built.status, 0, built.stdout + built.stderr);
  for (const kit of [join(bundleRoot, "cli/kit"), join(repo, "plugin/cli/kit")]) {
    for (const mirror of [".agents", ".claude"]) {
      const folder = join(kit, "files/core", mirror, "skills/issues/scripts");
      for (const [checker, expected] of [[readiness, result(0)], [gate, result(0, success)]]) {
        const packed = join(folder, checker.split(/[/\\]/).at(-1));
        assert.deepEqual(readFileSync(packed), readFileSync(checker));
        assert.deepEqual(run(process.execPath, [packed, path]), expected);
      }
    }
  }
});

function makeGitFixture(run) {
  const cwd = tmp();
  const git = (args, env = safeEnv()) => {
    const child = run("git", args, { cwd, env });
    assert.equal(child.status, 0, child.stderr);
    return child.stdout.trim();
  };
  // Archived test trees use the same pre-existing commit as an ordinary local checkout.
  const rev = process.env.ONRAILS_1201_GIT_SOURCE ?? repo;
  const objects = git(["-C", rev, "rev-parse", "--path-format=absolute", "--git-path", "objects"]);
  const sha = git(["-C", rev, "rev-parse", "HEAD"]);
  const redirected = join(tmp(), "separate.git");
  git(["init", "-q"]);
  git(["remote", "add", "origin", "https://github.com/linked-owner/demo.git"]);
  git(["init", "-q", "--bare", redirected]);
  const external = safeEnv({ GIT_DIR: redirected });
  git(["remote", "add", "origin", "https://github.com/separate-owner/demo.git"], external);
  for (const dir of [join(cwd, ".git"), redirected]) put(dir, "objects/info/alternates", objects + "\n");
  const linked = join(tmp(), "linked");
  git(["-c", "core.hooksPath=" + join(cwd, "unused"), "worktree", "add", "--quiet", "--no-checkout", "--detach", linked, sha]);
  const hooks = join(cwd, ".git", "hooks");
  const marker = join(cwd, "hook.log");
  for (const name of ["post-checkout", "reference-transaction"]) {
    fake(hooks, name, '#!/usr/bin/env node\nrequire("node:fs").writeFileSync(process.env.FIXTURE_HOOK_LOG, "ran");\n');
  }
  git(["config", "core.hooksPath", hooks]);
  git(["config", "core.hooksPath", hooks], external);
  return { cwd, git, linked, marker, redirected, sha };
}

test("Git setup: GIT_DIR, hooks, worktrees and tags preserve file and offline gate output", () => {
  const run = runner();
  const { cwd, git, linked, marker, redirected, sha } = makeGitFixture(run);
  const path = join(cwd, "1201-case.md");
  writeFileSync(path, complete);
  const trust = { HOME: tmp(), USERPROFILE: tmp(), ONRAILS_TRUSTED_ACCOUNTS: "", FIXTURE_HOOK_LOG: marker };
  const noLaunch = launchers();
  for (const tagged of [false, true]) {
    if (tagged) git(["-c", "core.hooksPath=" + join(cwd, "unused"), "tag", "fixture-tag", sha]);
    const env = safeEnv({ ...trust, GIT_DIR: redirected });
    const configAndRefs = (extra) => [git(["config", "--local", "--list"], extra), git(["for-each-ref"], extra)];
    const before = [configAndRefs(env), configAndRefs()];
    const fileEnv = safeEnv({ ...trust, GIT_DIR: redirected, FIXTURE_LAUNCH_LOG: noLaunch.log }, { bins: [noLaunch.dir] });
    assert.deepEqual(run(process.execPath, [readiness, path], { cwd: linked, env: fileEnv }), result(0));
    assert.deepEqual(run(process.execPath, [gate, path], { cwd: linked, env: fileEnv }), result(0, success));
    assert.equal(existsSync(noLaunch.log), false);

    const record = { number: 1201, editor: null, lastEditedAt: null, body: complete };
    for (const [settings, owner, other] of [[safeEnv(trust), "linked-owner", "separate-owner"], [env, "separate-owner", "linked-owner"]]) {
      const check = (login) => run(process.execPath, [gate, "--github"], { cwd: linked, env: settings,
        input: JSON.stringify([{ ...record, author: { login, type: "User" } }]) });
      assert.deepEqual(check(owner), result(0, success));
      assert.deepEqual(check(other), result(2, "", "check-gate-acs: expected a JSON list of issues with number, title, body and author on stdin, or issue files (issue #1201 has an unverified author or editor).\n"));
    }
    assert.deepEqual([configAndRefs(env), configAndRefs()], before);
    assert.equal(existsSync(marker), false);
  }
});
