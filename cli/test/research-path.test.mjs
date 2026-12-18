import assert from "node:assert/strict";
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { outline } from "./check-outline-helpers.mjs";
import { findCommand } from "../src/system.mjs";
import { spawnSync } from "./child.mjs";
import { exists, fake, put, read, safeEnv, tmp } from "./helpers.mjs";

const skills = fileURLToPath(new URL("../../.agents/skills/", import.meta.url));
const script = join(skills, "research/scripts/research-path.mjs");
const outlineGate = join(skills, "../tools/writing/scripts/check-outline.mjs");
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

// gitBins: folders put first on the PATH of the fixture's own setup git calls only, never the script's.
function fixture({ initialized = true, legacy = false, realGit = false, host = "github.com", gitBins = [] } = {}) {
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
  const gitEnv = safeEnv(gitSettings, { bins: gitBins });
  // Setup git has no timeout of its own: one call can take over 5 s on a loaded machine (#1553).
  const git = (dir, ...args) => {
    const result = spawnSync("git", ["-C", dir, ...args], { env: gitEnv, encoding: "utf8" });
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

test("AC-1315-2: private research accepts explicit default HTTPS and SSH ports", () => {
  const f = fixture({ realGit: true });
  f.init(f.library, `https://github.com:443/${repo}.git`);
  f.git(f.library, "remote", "set-url", "--push", "origin", `ssh://git@github.com:22/${repo}.git`);
  f.profile('location = "private"');
  f.personal(repo);
  success(f.run(), f.library);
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
  ["an HTTPS remote with a query before the library host", (f) => f.init(f.library, `https://example.invalid?@github.com/${repo}.git`)],
  ["an HTTPS remote with a fragment before the library host", (f) => f.init(f.library, `https://example.invalid#@github.com/${repo}.git`)],
  ["an HTTPS remote with userinfo", (f) => f.init(f.library, `https://reader@github.com/${repo}.git`)],
  ["an HTTPS remote on a non-default port", (f) => f.init(f.library, `https://github.com:8443/${repo}.git`)],
  ["an SSH remote with the wrong user", (f) => f.init(f.library, `ssh://reader@github.com/${repo}.git`)],
  ["an SSH remote on a non-default port", (f) => f.init(f.library, `ssh://git@github.com:2222/${repo}.git`)],
  ...["?", "#", "@"].map((delimiter) => [`an scp-style remote with ${delimiter} in the path`,
    (f) => f.init(f.library, `git@github.com:${repo}${delimiter}extra`)]),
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

// Exact items that only read or check research in these skills (CTO ruling on #1315).
const READ_ONLY_ITEMS = {
  "back/SKILL.md": [
    "   - List stale research: `node .agents/skills/research/scripts/check-research.mjs docs/research --stale`.",
  ],
  "idea/SKILL.md": [
    "- `docs/` holds the vision, features, MVP, decisions, stack, architecture, security policy, design, wireframes, pyramid, state and, in `repo` mode, `research/README.md`.",
  ],
  "join/SKILL.md": [
    "The app runs locally, the commands are recorded, every convention clash has a decision, `docs/map.md`, `docs/state.md` and, in `repo` mode, `docs/research/README.md` exist, and the person has read the new `AGENTS.md`.",
  ],
  "idea/references/naming.md": [
    "2. **Suggest 5–7 names** in a table: the name, what it means, why it fits this product, and any risk you know of (an existing product, a hard spelling). Check every name against the competitor scan (`docs/research/competitors.md` or `kickoff/research/competitors.md`) and drop any that's close to a competitor's. Mark your pick. Don't claim a domain or trademark is free unless you actually checked. For a private scan, use its plain handoff to check the shortlist.",
  ],
  "research/SKILL.md": [
    "   - **Read the repo index in `repo` mode.** Check `docs/research/README.md` for each named question.",
    "7. **Check it:** `node .agents/skills/research/scripts/check-research.mjs docs/research/`. Done when it passes.",
  ],
  "stack-tanstack-start/SKILL.md": [
    [
      "**Commands.** `pnpm check` runs lint, typecheck, knip, dupes, check:migrations, check:suspicious, check:install-scripts,",
      "check:domains, test and build (about 30 s). `check:domains` fails on a web address whose host is not in",
      "`allowed-domains.txt` (one domain a line, `*.domain` for subdomains; `localhost`, loopback and the `.invalid`, `.example`,",
      "`.test` and example.com names need no line; the kit's own `.agents`, `.claude` and `.codex` are excluded in the script) and",
      "names the file, line and host: a new place the code talks to is a line in that file, and `pr-rules.mjs` sends any change to",
      "it to the risky lane (#871). `check:suspicious` fails on code that builds or runs code at run time (`eval`, the `Function`",
      "constructor, a timer or shell given a string), a decoder next to what runs or writes its output, and a long encoded or",
      "escaped blob; it names the file and line and never prints the text. A real use passes only with `suspicious-code-allow",
      "<rule>: <reason> <link to the pr-security review>` in a comment on that line or the line above. Never run the code to see",
      "what it does: decode it in a script. `check:install-scripts` reads the install scripts of every installed package (and the",
      "files they run) as text with the same rules, never running them; an allow comment in a dependency clears nothing, so a",
      "reviewed package is accepted with `--allow <name>@<version>` in the script line. What `check:install-scripts` cannot see:",
      "scripts that call `python`, `make` or `sh` are read as text and not followed (the `.py` or `.sh` file a script names is",
      "scanned, but what it runs in turn is not, and a `Makefile` is not read), and the same goes for a `require`d file, an `eval`",
      "of a variable and a binary a package ships; the full list is in the kit's `docs/decisions/874-1.md` (#892). **Before",
      "merge,** the agent that runs the local gate (`coordinate`; it posts the `onrails/check` commit status) runs `pnpm check` and",
      "`pnpm test:e2e`, then this pack's `pnpm check:merge` (the bundle budgets, migrations match the tables, the audit, licences,",
      "no Clerk files, `docs/research`, gitleaks, Semgrep and the screenshots), and the pull request rules with the kit's",
      "`pr-rules.mjs` from its checkout of main (the rules of `pnpm pr:rules <n>`, with `feat/` and `fix/` branches only), never",
      "the pull request's own script. `check:merge` skips what the machine can't run (no Docker, say) and names it: put every skip",
      "in the gate's comment. Lint warnings (size, complexity) print but don't fail: split by responsibility when one appears. The",
      "pre-commit hook lints only the staged files, with types, in a few seconds. **Short on memory** (`ask`, \"Try before you",
      "block\"): `pnpm check:lowmem` runs the same steps, one at a time, with one Vitest worker (`--maxWorkers=1`); `pnpm test:e2e",
      "--workers=1` runs Playwright with one worker.",
    ].join(" "),
  ],
};

function skillsWithoutResearchResolver(root) {
  const readers = new Set(["idea/templates/research-index.md", "writing-for-people/templates/post-outline.md"]);
  const delegated = new Set(["research/references/library.md"]);
  return readdirSync(root, { recursive: true }).map((path) => path.replaceAll("\\", "/"))
    .filter((path) => path.endsWith(".md") && !readers.has(path))
    .filter((path) => {
      const text = read(root, path);
      const writes = unguardedResearchWrites(text).some((item) => !READ_ONLY_ITEMS[path]?.includes(item.replace(/\r?\n$/, "")));
      return writes || (delegated.has(path) && !text.includes("research-path.mjs"));
    });
}

test("AC-1315-5: every skill that writes research uses research-path.mjs", () => {
  const unguarded = skillsWithoutResearchResolver(skills);
  assert.deepEqual(unguarded.sort(), []);
});

test("AC-1315-5: the skill check catches a write appended to an exempt read-only step", () => {
  const root = tmp();
  const path = "back/SKILL.md";
  const text = read(skills, path);
  const item = text.split(/\r?\n/).find((line) => line.trimStart().startsWith("- List stale research:"));
  assert.ok(item);
  put(root, path, text);
  assert.deepEqual(skillsWithoutResearchResolver(root), []);

  put(root, path, text.replace(item, `${item} Copy the draft to docs/research/topic.md.`));
  assert.deepEqual(skillsWithoutResearchResolver(root), [path]);

  put(root, path, text);
  put(root, "other/SKILL.md", `${item}\n`);
  assert.deepEqual(skillsWithoutResearchResolver(root), ["other/SKILL.md"]);
});

function pushFixture(options = {}) {
  const f = fixture({ realGit: true, ...options });
  f.init(f.library, url, "-b", "main");
  f.profile('location = "private"');
  f.personal(repo);
  return f;
}

// Each case sets a config that makes a bare `git push` pick a remote other than origin.
const pushElsewhere = {
  "remote.pushDefault names another remote": (f) => f.git(f.library, "config", "remote.pushDefault", "other"),
  "the checked-out branch's pushRemote names another remote": (f) =>
    f.git(f.library, "config", "branch.main.pushRemote", "other"),
  "another branch's pushRemote names another remote": (f) => f.git(f.library, "config", "branch.side.pushRemote", "other"),
  "one of several push defaults names another remote": (f) => {
    f.git(f.library, "config", "--add", "remote.pushDefault", "origin");
    f.git(f.library, "config", "--add", "remote.pushDefault", "other");
  },
  "a later push default names origin after another remote": (f) => {
    f.git(f.library, "config", "--add", "remote.pushDefault", "other");
    f.git(f.library, "config", "--add", "remote.pushDefault", "origin");
  },
  "the push default is Origin, a different remote name": (f) => f.git(f.library, "config", "remote.pushDefault", "Origin"),
  "an upper-case key names another remote": (f) => f.git(f.library, "config", "REMOTE.PUSHDEFAULT", "other"),
  "an upper-case pushRemote key names another remote": (f) => f.git(f.library, "config", "branch.main.PUSHREMOTE", "other"),
  "the global config's push default names another remote": (f) =>
    f.git(f.library, "config", "--global", "remote.pushDefault", "other"),
};

for (const [name, configure] of Object.entries(pushElsewhere)) {
  test(`AC-1322-1: WHEN ${name} THEN research-path exits non-zero with the setup step, naming no library or path`, () => {
    const f = pushFixture();
    success(f.run(), f.library);
    configure(f);
    const actual = f.run();
    refused(actual);
    assert.ok(!actual.stderr.includes(f.root) && !actual.stderr.includes("fixture-library"));
  });
}

test("AC-1322-1: push defaults that name only origin, or none, keep the checkout", () => {
  const f = pushFixture();
  success(f.run(), f.library);
  f.git(f.library, "config", "remote.pushDefault", "origin");
  f.git(f.library, "config", "branch.main.pushRemote", "origin");
  f.git(f.library, "config", "branch.side.pushRemote", "origin");
  success(f.run(), f.library);
});

test("AC-1553-1: WHEN a fixture git call takes longer than 5 s THEN the AC-1322-1 checks still pass", {
  skip: win && "the slow git stand-in is a shell script",
}, () => {
  const slow = tmp("onrails slow git ");
  // Only `git init` waits, so the test adds one delay, not one per setup call.
  fake(slow, "git", `#!/bin/sh\nif [ "$3" = init ]; then sleep 6; printf slept > '${join(slow, "slept")}'; fi\nexec '${findCommand("git")}' "$@"\n`);
  const f = pushFixture({ gitBins: [slow] });
  assert.ok(exists(slow, "slept"), "the setup git went through the slow stand-in");
  success(f.run(), f.library);
  pushElsewhere["remote.pushDefault names another remote"](f);
  refused(f.run());
});

test("AC-1322-2: WHEN references/library.md gives a push step THEN it names origin explicitly", () => {
  const text = read(skills, "research/references/library.md");
  const pushes = text.match(/\bgit push\b[^`\n]*/g) ?? [];
  assert.ok(pushes.length > 0, "the library steps push with an explicit command");
  for (const push of pushes) assert.match(push, /^git push origin \S/);
  // A sentence that tells the reader to push must carry the command, so Git never picks the remote itself.
  // "Push" opening a sentence, or "then/and push the|it|with|to", is an instruction; "push URLs" is not.
  const ask = /^(?:[-*\d.)\s]|\*\*)*push\b|\b(?:then|and)\s+push\s+(?:the|it|with|to)\b/i;
  const asks = text.split(/\r?\n|(?<=[.?!])\s+/).filter((sentence) => ask.test(sentence.trim()));
  assert.ok(asks.length > 0);
  for (const sentence of asks) assert.match(sentence, /`git push origin \S[^`]*`/);
});
