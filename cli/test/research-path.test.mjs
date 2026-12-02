import assert from "node:assert/strict";
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { outline } from "./check-outline-helpers.mjs";
import { spawnSync } from "./child.mjs";
import { exists, fake, put, read, safeEnv, tmp } from "./helpers.mjs";

const skills = fileURLToPath(new URL("../../.agents/skills/", import.meta.url));
const script = join(skills, "research/scripts/research-path.mjs");
const outlineGate = join(skills, "writing-for-people/scripts/check-outline.mjs");
const repo = "fixture-owner/fixture-library";
const url = `https://github.com/${repo}`;
const setup = /^Setup step for you · [^\n]+\n$/;
const win = process.platform === "win32";

function snapshot(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true }).map((entry) => {
    const path = join(entry.parentPath, entry.name);
    return [path, entry.isFile() ? readFileSync(path, "utf8") : null];
  });
}

function fixture({ initialized = true, legacy = false } = {}) {
  const root = tmp("onrails routing ");
  const foreign = join(root, "parent");
  const project = join(foreign, "project with spaces");
  const [home, library, worktree, bin, prefix] = ["home", "checkout folder", "write worktree", "bin", "prefix"].map((name) => join(root, name));
  mkdirSync(join(project, "docs"), { recursive: true });
  mkdirSync(prefix);
  mkdirSync(join(home, ".git"), { recursive: true });
  put(foreign, ".git/hooks/post-checkout", "hook sentinel\n");
  put(foreign, ".git/refs/tags/existing", "tag sentinel\n");
  if (initialized) mkdirSync(join(project, ".git"));
  put(library, "index.md", "library index\n");
  put(worktree, "index.md", "worktree index\n");
  const env = safeEnv({ HOME: home, USERPROFILE: home, npm_config_prefix: prefix, RESEARCH_SPY: join(bin, "unexpected"),
    RESEARCH_CALLS: join(bin, "calls"), GIT_DIR: join(foreign, ".git"), GIT_WORK_TREE: foreign,
    GIT_INDEX_FILE: join(foreign, ".git/index") }, { bins: [bin] });
  const suffix = win ? ".cmd" : "";
  fake(bin, `gh${suffix}`, win
    ? `@echo off\necho %2>>"%RESEARCH_CALLS%"\nif "%2"=="repos/${repo}" (echo true& exit /b 0)\nif "%2"=="repos/fixture-owner/public" (echo false& exit /b 0)\nif "%2"=="repos/fixture-owner/unknown" (echo null& exit /b 0)\necho ${url} 1>&2\nexit /b 1\n`
    : `#!/bin/sh\nprintf '%s\\n' "$2" >> "$RESEARCH_CALLS"\ncase "$2" in\n  repos/${repo}) echo true ;;\n  repos/fixture-owner/public) echo false ;;\n  repos/fixture-owner/unknown) echo null ;;\n  *) echo '${url}' >&2; exit 1 ;;\nesac\n`);
  for (const name of ["git", "npm", "npx", "corepack"]) {
    fake(bin, name + suffix, win ? '@echo called>"%RESEARCH_SPY%"\r\nexit /b 8\r\n'
      : '#!/bin/sh\nprintf called > "$RESEARCH_SPY"\nexit 8\n');
  }
  const calls = () => exists(bin, "calls") ? read(bin, "calls").trim().split(/\r?\n/) : [];
  const profile = (body) => put(project, "docs/profile.toml", `[research]\r\n${body}\r\n`);
  const personal = (name, path = library) => put(home, `${legacy ? ".ai-dev-workflow" : ".onrails"}/profile.toml`,
    `[research]\r\nlibrary = "${name}"\r\nlibrary_path = '${path}'\r\n`);
  function invoke(file, args, cwd) {
    const dirs = [foreign, home, library, worktree, prefix];
    const before = dirs.map(snapshot);
    const output = openSync(join(root, "stdout"), "w");
    const errors = openSync(join(root, "stderr"), "w");
    let result;
    try {
      result = spawnSync(process.execPath, [file, ...args], { env, cwd,
        stdio: ["ignore", output, errors], timeout: 5000 });
    } finally {
      closeSync(output);
      closeSync(errors);
    }
    if (result.error) throw result.error;
    assert.deepEqual(dirs.map(snapshot), before);
    assert.ok(!exists(bin, "unexpected"), "no Git or package-manager calls");
    assert.deepEqual(readdirSync(prefix), []);
    const stdout = read(root, "stdout");
    const stderr = read(root, "stderr");
    for (const output of [stdout, stderr]) assert.doesNotMatch(output, /fixture-owner\/|https:\/\//);
    assert.ok(!stderr.includes(library) && !stderr.includes(worktree), "diagnostics keep checkout paths private");
    return { status: result.status, stdout, stderr };
  }
  return { project, library, worktree, calls, profile, personal, invoke,
    run: (...args) => invoke(script, [project, ...args], home) };
}

const success = (actual, folder) => assert.deepEqual(actual, { status: 0, stdout: folder + "\n", stderr: "" });
function refused(actual) {
  assert.equal(actual.status, 1);
  assert.equal(actual.stdout, "");
  assert.match(actual.stderr, setup);
}

test("AC-1315-1: unset and explicit repo modes return the project folder without probing GitHub", () => {
  const f = fixture();
  f.personal(repo);
  const folder = join(f.project, "docs", "research");
  success(f.run(), folder);
  f.profile('offered = true');
  success(f.run(), folder);
  f.profile('location = "repo"');
  success(f.run(), folder);
  assert.deepEqual(f.calls(), []);
});

test("AC-1315-2: verified private research uses the configured checkout or the supplied writing worktree", () => {
  const f = fixture();
  f.profile('location = "private"\r\nlibrary = "project/decoy"\r\nlibrary_path = "decoy"');
  f.personal(repo);
  success(f.run(), f.library);
  success(f.run(f.worktree), f.worktree);
  assert.deepEqual(f.calls(), [`repos/${repo}`, `repos/${repo}`]);

  put(f.worktree, "outline.md", outline({ research: "index.md", approved_by: "AI pick, not reviewed" }));
  const args = ["ready", join(f.worktree, "outline.md"), "--library-checkout", f.worktree];
  const blocked = f.invoke(outlineGate, args, f.project);
  assert.equal(blocked.status, 1);
  assert.match(blocked.stdout, /needs the person's approval/);
  put(f.project, "docs/stack.md", "- **Level:** full\n");
  assert.deepEqual(f.invoke(outlineGate, args, f.project),
    { status: 0, stdout: "opener: AI pick, not reviewed\n", stderr: "" });
});

test("AC-1315-3: private setup failures keep both output streams free of library details", () => {
  const f = fixture();
  f.profile('location = "private"\r\nlibrary = "project/decoy"');
  refused(f.run());
  for (const name of ["public", "unknown", "unreachable"]) {
    f.personal(`fixture-owner/${name}`);
    refused(f.run());
  }
  for (const path of ["", join(f.library, "missing"), f.project, join(f.project, "docs")]) {
    f.personal(repo, path);
    refused(f.run());
  }
  assert.deepEqual(f.calls().slice(0, 3), ["public", "unknown", "unreachable"].map((name) => `repos/fixture-owner/${name}`));
});

test("AC-1315-4: the named project controls routing before and after git init, including a gitfile", () => {
  const f = fixture({ initialized: false, legacy: true });
  const check = (parent) => {
    f.profile('location = "repo"');
    success(f.run(), join(f.project, parent, "research"));
    f.profile('location = "private"\r\nlibrary = "project/decoy"');
    for (const name of ["", "fixture-owner/public"]) {
      f.personal(name);
      refused(f.run());
    }
    f.personal(repo);
    success(f.run(), f.library);
  };
  success(f.run(), join(f.project, "kickoff", "research"));
  check("kickoff");
  mkdirSync(join(f.project, ".git"));
  check("docs");
  const linked = fixture({ initialized: false });
  put(linked.project, ".git", "gitdir: ../.git/worktrees/project\n");
  success(linked.run(), join(linked.project, "docs", "research"));
});

test("AC-1315-5: every skill that writes research uses research-path.mjs", () => {
  const readers = new Set(["idea/templates/research-index.md", "writing-for-people/templates/post-outline.md"]);
  const delegated = new Set(["research/references/library.md"]);
  const unguarded = readdirSync(skills, { recursive: true }).map((path) => path.replaceAll("\\", "/"))
    .filter((path) => path.endsWith(".md") && !readers.has(path))
    .filter((path) => {
      const text = read(skills, path);
      return (delegated.has(path) || /(?:docs|kickoff)\/research\/|\bresearch\/README\.md/.test(text))
        && !text.includes("research-path.mjs");
    });
  assert.deepEqual(unguarded.sort(), []);
});
