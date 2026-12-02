import assert from "node:assert/strict";
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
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

function fixture({ initialized = true, legacy = false, realGit = false, host = "github.com" } = {}) {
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
  const gitSettings = { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, GIT_CONFIG_NOSYSTEM: "1" };
  const gitEnv = safeEnv(gitSettings);
  const git = (dir, ...args) => {
    const result = spawnSync("git", ["-C", dir, ...args], { env: gitEnv, encoding: "utf8", timeout: 5000 });
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  };
  const init = (dir, remote, ...flags) => {
    mkdirSync(dir, { recursive: true });
    git(dir, "init", "--template=", ...flags);
    if (remote) git(dir, "remote", "add", "origin", remote);
  };
  const env = safeEnv({ ...gitSettings, GH_HOST: host, npm_config_prefix: prefix, RESEARCH_SPY: join(bin, "unexpected"),
    RESEARCH_CALLS: join(bin, "calls"), GIT_DIR: join(foreign, ".git"), GIT_WORK_TREE: foreign,
    GIT_INDEX_FILE: join(foreign, ".git/index") }, { bins: [bin] });
  const suffix = win ? ".cmd" : "";
  fake(bin, `gh${suffix}`, win
    ? `@echo off\necho %2>>"%RESEARCH_CALLS%"\nif "%2"=="repos/${repo}" if "%5"=="--hostname" if "%6"=="${host}" (echo true& exit /b 0)\nif "%2"=="repos/fixture-owner/public" (echo false& exit /b 0)\nif "%2"=="repos/fixture-owner/unknown" (echo null& exit /b 0)\necho ${url} 1>&2\nexit /b 1\n`
    : `#!/bin/sh\nprintf '%s\\n' "$2" >> "$RESEARCH_CALLS"\ncase "$2" in\n  repos/${repo}) [ "$5" = --hostname ] && [ "$6" = '${host}' ] && echo true ;;\n  repos/fixture-owner/public) echo false ;;\n  repos/fixture-owner/unknown) echo null ;;\n  *) echo '${url}' >&2; exit 1 ;;\nesac\n`);
  for (const name of [...(realGit ? [] : ["git"]), "npm", "npx", "corepack"]) {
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
    assert.ok(!exists(bin, "unexpected"), "no unexpected Git or package-manager calls");
    assert.deepEqual(readdirSync(prefix), []);
    const stdout = read(root, "stdout");
    const stderr = read(root, "stderr");
    for (const output of [stdout, stderr]) assert.doesNotMatch(output, /fixture-owner\/|https:\/\//);
    assert.ok(!stderr.includes(library) && !stderr.includes(worktree), "diagnostics keep checkout paths private");
    return { status: result.status, stdout, stderr };
  }
  return { root, project, library, worktree, calls, profile, personal, invoke, init, git,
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
  const f = fixture({ realGit: true });
  f.init(f.library, `${url}.git`);
  f.init(f.worktree, `ssh://git@github.com/${repo}.git`, "--separate-git-dir", join(f.worktree, "git metadata"));
  f.git(f.worktree, "remote", "set-url", "--push", "origin", `git@github.com:${repo}.git`);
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

test("AC-1315-2: the GitHub privacy check and both Git remotes use the same host", () => {
  const host = "github.example";
  const f = fixture({ realGit: true, host });
  f.init(f.library, `https://${host}/${repo}`);
  f.profile('location = "private"');
  f.personal(repo);
  success(f.run(), f.library);
  f.git(f.library, "remote", "set-url", "--push", "origin", url);
  refused(f.run());
});

for (const [name, prepare] of [
  ["a plain folder", () => {}],
  ["a checkout without origin", (f) => f.init(f.library)],
  ["a wrong fetch remote", (f) => {
    f.init(f.library, "https://github.com/fixture-owner/other");
    f.git(f.library, "remote", "set-url", "--push", "origin", url);
  }],
  ["a wrong push remote", (f) => {
    f.init(f.library, url);
    f.git(f.library, "remote", "set-url", "--push", "origin", "git@github.com:fixture-owner/other");
  }],
  ["an additional wrong push remote", (f) => {
    f.init(f.library, url);
    f.git(f.library, "remote", "set-url", "--push", "origin", url);
    f.git(f.library, "remote", "set-url", "--add", "--push", "origin", "git@github.com:fixture-owner/other");
  }],
  ["a remote on a different host", (f) => f.init(f.library, `https://github.example/${repo}`)],
  ["a checkout subdirectory", (f) => f.init(f.root, url)],
]) {
  test(`AC-1315-2: private research refuses ${name} as either checkout input`, () => {
    const f = fixture({ realGit: true });
    prepare(f);
    f.profile('location = "private"');
    f.personal(repo);
    refused(f.run());
    refused(f.run(f.library));
    const file = join(f.library, "outline.md");
    put(f.library, "outline.md", outline({ research: "index.md" }));
    refused(f.invoke(outlineGate, ["ready", file, "--library-checkout", f.library], f.project));
  });
}

function privatePost() {
  const f = fixture({ realGit: true });
  f.init(f.library, url);
  f.profile('location = "private"');
  f.personal(repo);
  return { ...f, ready: (file) => f.invoke(outlineGate, ["ready", file, "--library-checkout", f.library], f.project) };
}

test("AC-1315-2: ready requires a library checkout argument in private mode", () => {
  const f = privatePost();
  put(f.project, "docs/research/topic.md", "project dossier\n");
  put(f.project, "outline.md", outline({ research: "docs/research/topic.md" }));
  const args = ["ready", "outline.md"];
  refused(f.invoke(outlineGate, args, f.project));

  f.profile('location = "repo"');
  assert.equal(f.invoke(outlineGate, args, f.project).status, 0);
});

test("AC-1315-2: ready refuses a project outline with a library dossier", () => {
  const f = privatePost();
  put(f.project, "outline.md", outline({ research: "index.md" }));
  const result = f.ready(join(f.project, "outline.md"));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /outline must be inside the verified library checkout/);
});

test("AC-1315-2: ready checks both private files' real paths", (t) => {
  const f = privatePost();
  put(f.project, "outline.md", outline({ research: "index.md" }));
  put(f.project, "dossier.md", "project dossier\n");
  put(f.library, "outline.md", outline({ research: "index.md" }));
  try {
    symlinkSync(join(f.project, "outline.md"), join(f.library, "outline-link.md"), "file");
    symlinkSync(join(f.project, "dossier.md"), join(f.library, "dossier-link.md"), "file");
    symlinkSync(join(f.library, "outline.md"), join(f.project, "outline-link.md"), "file");
    symlinkSync(join(f.library, "index.md"), join(f.library, "index-link.md"), "file");
  } catch (error) {
    if (!win || error.code !== "EPERM") throw error;
    t.skip("Windows needs permission to make file symlinks");
    return;
  }

  const writeOutline = (research) => put(f.library, "outline.md", outline({ research }));
  writeOutline("dossier-link.md");
  const dossierOutside = f.ready(join(f.library, "outline.md"));
  assert.equal(dossierOutside.status, 1);
  assert.match(dossierOutside.stdout, /research file must be a non-empty file inside the verified library checkout/);

  writeOutline("index-link.md");
  const outlineOutside = f.ready(join(f.library, "outline-link.md"));
  assert.equal(outlineOutside.status, 1);
  assert.match(outlineOutside.stderr, /outline must be inside the verified library checkout/);
  assert.equal(f.ready(join(f.project, "outline-link.md")).status, 0);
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
  const f = fixture({ initialized: false, legacy: true, realGit: true });
  f.init(f.library, url);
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
  f.init(f.project);
  check("docs");
  const linked = fixture({ initialized: false });
  put(linked.project, ".git", "gitdir: ../.git/worktrees/project\n");
  success(linked.run(), join(linked.project, "docs", "research"));
});

const RESEARCH_PATH = /\b(?:(?:docs|kickoff)\/research\b(?![.-][\w-])|research\/README\.md\b)/;
const STEP = /^(\d+)[.)][ \t]+/;
const RESOLVER = /\bresearch-path\.mjs\b/;

function unguardedResearchWrites(text) {
  // A paragraph, numbered step or nested bullet must name the resolver or delegate to a step in its section.
  return text.split(/(?=^#{1,6}[ \t])/m).flatMap((section) => {
    const items = section.split(/\r?\n(?=[ \t]*(?:\d+[.)]|[-+*])[ \t])|\r?\n(?:[ \t]*\r?\n)+(?![ \t]|\r?\n|`{3})/);
    const resolved = new Set(items.filter((item) => RESOLVER.test(item)).map((item) => STEP.exec(item)?.[1]));
    return items.filter((item) => {
      if (!RESEARCH_PATH.test(item) || RESOLVER.test(item)) return false;
      const step = /\bas step (\d+) says\b/i.exec(item)?.[1];
      return !step || !resolved.has(step);
    });
  });
}

test("AC-1315-5: the skill check catches a copy to a bare research directory", () => {
  for (const parent of ["docs", "kickoff"]) {
    const write = `1. Run \`cp draft.md ${parent}/research\`.`;
    assert.deepEqual(unguardedResearchWrites(write), [write]);
  }
  const target = "   - `docs/research/`";
  assert.deepEqual(unguardedResearchWrites(`1. Create these folders:\n${target}`), [target]);
  const numberedTarget = "1. `kickoff/research`";
  assert.deepEqual(unguardedResearchWrites(numberedTarget), [numberedTarget]);
});

test("AC-1315-5: the skill check catches writes when only another item names the resolver", () => {
  const write = "   - Run `cp draft.md docs/research/`.";
  const skill = `1. Run \`research-path.mjs\` before writing the brief.\n2. Save the draft.\n${write}`;
  assert.deepEqual(unguardedResearchWrites(skill), [write]);
  assert.deepEqual(unguardedResearchWrites(`${skill} Run \`research-path.mjs\` before the copy.`), []);
  assert.deepEqual(unguardedResearchWrites(`${skill} Use the folder as step 1 says.`), []);
  assert.deepEqual(unguardedResearchWrites(`${skill} Use the folder as step 2 says.`), [`${write} Use the folder as step 2 says.`]);
  const check = "1. Write the result. Check the current dossier in `docs/research`.";
  assert.deepEqual(unguardedResearchWrites(check), [check]);
});

test("AC-1315-5: the skill check requires a resolver for the destination anywhere in a step", () => {
  const write = "1. Write the dossier. Destination: docs/research/topic.md.";
  assert.deepEqual(unguardedResearchWrites(write), [write]);
  assert.deepEqual(unguardedResearchWrites(`${write} Run \`research-path.mjs\` first.`), []);

  const target = "   - Destination: `kickoff/research`.";
  assert.deepEqual(unguardedResearchWrites(`1. Prepare the brief.\n${target}`), [target]);
  const continued = "2. Run `research-path.mjs` first.\n\n   Destination: docs/research/topic.md.";
  assert.deepEqual(unguardedResearchWrites(continued), []);
});

test("AC-1315-5: every skill that writes research uses research-path.mjs", () => {
  const readers = new Set(["idea/templates/research-index.md", "writing-for-people/templates/post-outline.md"]);
  const delegated = new Set(["research/references/library.md"]);
  // Steps that only read or check research, word for word as on main; they write nothing (CTO call on #1315: keep them).
  const reads = ["- List stale research:", "- `docs/` holds the vision", "The app runs locally, the commands are recorded",
    "2. **Suggest 5–7 names**", "- **Read the repo index in `repo` mode.**", "7. **Check it:**", "**Commands.** `pnpm check` runs lint"];
  const writes = (text) => unguardedResearchWrites(text).filter((item) => !reads.some((start) => item.trim().startsWith(start)));
  const unguarded = readdirSync(skills, { recursive: true }).map((path) => path.replaceAll("\\", "/"))
    .filter((path) => path.endsWith(".md") && !readers.has(path))
    .filter((path) => {
      const text = read(skills, path);
      return writes(text).length || (delegated.has(path) && !text.includes("research-path.mjs"));
    });
  assert.deepEqual(unguarded.sort(), []);
});
