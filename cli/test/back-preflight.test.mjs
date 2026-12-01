import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { capture } from "./agent-identity-fakes.mjs";
import { logger, put, safeEnv, tmp } from "./helpers.mjs";
import { fakeSys, HEALTHY } from "./preflight-fakes.mjs";
import { main, probe } from "../../.agents/skills/ask/scripts/preflight.mjs";
import { recordLine } from "../../.agents/skills/ask/scripts/preflight-output.mjs";

test("AC-1094-1: WHEN /back runs preflight on main THEN it records locally and leaves tracked files alone", async () => {
  const root = tmp("onrails-back-preflight-");
  const dir = join(root, "project");
  const home = join(root, "home");
  put(dir, "docs/state.md", "# State\n");
  const git = (...args) => {
    const result = capture("git", args, dir, safeEnv());
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  git("init", "--quiet", "--initial-branch=main");
  git("add", "docs/state.md");
  const back = readFileSync(new URL("../../.agents/skills/back/SKILL.md", import.meta.url), "utf8");
  const [, flags] = /node \.agents\/skills\/ask\/scripts\/preflight\.mjs ([^`]+)`/.exec(back);
  const argv = [dir, ...flags.split(" ")];
  const system = () => ({ ...fakeSys({ answers: HEALTHY }), home });
  assert.equal(await main(argv, { sys: system(), log: logger(), bases: [] }), 0);
  assert.equal(git("diff", "--name-only"), "");
  assert.equal(git("ls-files", "--others", "--exclude-standard"), "");
  const records = join(home, ".onrails", "preflight");
  const files = readdirSync(records);
  assert.equal(files.length, 1);
  assert.match(readFileSync(join(records, files[0]), "utf8"), /\*\*Environment:\*\* ok · checked/);

  const again = system();
  const log = logger();
  assert.equal(await main(argv, { sys: again, log, bases: [] }), 0);
  assert.deepEqual(again.calls, []);
  assert.match(log.text(), /Skipped the probes/);
});

test("AC-1094-1: /back repeats local recording after recovery and sends Waiting on you edits through a PR", () => {
  const runbook = readFileSync(new URL("../../.agents/skills/ask/references/preflight.md", import.meta.url), "utf8");
  const recovery = runbook.slice(runbook.indexOf("## Fix everything in one batch"));
  assert.match(recovery, /For `\/back`, rerun with `--if-changed --record-local`/);
  assert.match(recovery, /For `\/back`, use `ask` steps 2 and 3.*Send any "Waiting on you" edit.*to the loop for a pull request/);
});

test("AC-1094-1: preflight repeats the Git write probe for a read-only checkout replacing one at the same path", {
  skip: process.platform === "win32" || process.getuid?.() === 0,
}, async () => {
  const root = tmp("onrails-replaced-checkout-");
  const dir = join(root, "project");
  const home = join(root, "home");
  const gitDir = join(dir, ".git");
  const env = safeEnv({ HOME: home, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
  const init = () => {
    put(dir, "package.json", "{}");
    const result = capture("git", ["init", "--quiet", "--initial-branch=main"], dir, env);
    assert.equal(result.status, 0, result.stderr);
  };
  const system = () => {
    const sys = fakeSys({ answers: HEALTHY });
    return { ...sys, home, run(cmd, args, opts) {
      if (cmd !== "git") return sys.run(cmd, args, opts);
      const result = capture(cmd, args, opts.cwd, env);
      return { ok: result.status === 0, out: result.stdout + result.stderr };
    } };
  };
  const argv = [dir, "--if-changed", "--record-local", "--json"];
  init();
  assert.equal(await main(argv, { sys: system(), log: logger(), bases: [] }), 0);
  renameSync(dir, join(root, "previous"));
  init();
  chmodSync(gitDir, 0o555);
  try {
    const log = logger();
    const code = await main(argv, { sys: system(), log, bases: [] });
    assert.equal(code, 1, log.text());
    const report = JSON.parse(log.text());
    assert.equal(report.results.find((result) => result.id === "git").status, "blocked");
  } finally {
    chmodSync(gitDir, 0o755);
  }
});

for (const destination of ["current checkout", "another worktree"]) {
  test(`AC-1094-1: /back probes without reading or saving a cache redirected to ${destination}`, { skip: process.platform === "win32" }, async () => {
    const root = tmp("onrails-redirected-preflight-");
    const dir = join(root, "project");
    const other = join(root, "other");
    const home = join(root, "home");
    const cache = join(home, ".onrails", "preflight");
    const state = "# State\n";
    put(dir, "docs/state.md", state);
    const argv = [dir, "--if-changed", "--record-local"];
    const system = () => ({ ...fakeSys({ answers: HEALTHY }), home });
    const git = (cwd, ...args) => {
      const result = capture("git", args, cwd, safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }));
      assert.equal(result.status, 0, result.stderr);
      return result.stdout;
    };
    git(dir, "init", "--quiet", "--initial-branch=main");
    const checkout = destination === "current checkout" ? dir : other;
    if (destination === "another worktree") {
      git(dir, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--quiet", "--allow-empty", "-m", "Fixture main");
      git(dir, "worktree", "add", "--quiet", "--detach", other);
      const common = (cwd) => git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir");
      assert.equal(common(other), common(dir));
    }
    const report = await probe(dir, system(), {}, { bases: [] });
    assert.equal(report.ok, true);
    const cleanHome = join(root, "clean-home");
    assert.equal(await main(argv, { sys: { ...system(), home: cleanHome }, log: logger(), bases: [] }), 0);
    const [record] = readdirSync(join(cleanHome, ".onrails", "preflight"));
    const tracked = `cache/${record}`;
    // A cache hit here would trust a record from the checkout and skip the probes.
    put(checkout, tracked, `${recordLine(report)}\n`);
    git(checkout, "add", tracked);
    mkdirSync(join(home, ".onrails"), { recursive: true });
    symlinkSync(join(checkout, "cache"), cache, "dir");
    const log = logger();
    assert.equal(await main(argv, { sys: system(), log, bases: [] }), 0);
    const skipped = /Skipped the probes/.test(log.text());
    // An expired or absent record must still leave the tracked destination untouched.
    put(checkout, tracked, "tracked sentinel\n");
    git(checkout, "add", tracked);
    assert.equal(await main(argv, { sys: system(), log: logger(), bases: [] }), 0);
    assert.deepEqual({ skipped, changed: git(checkout, "diff", "--name-only") }, { skipped: false, changed: "" });
    assert.equal(readFileSync(join(dir, "docs/state.md"), "utf8"), state);
  });
}

test("AC-1094-1: /back ignores a dangling local-cache link and runs the probes", { skip: process.platform === "win32" }, async () => {
  const root = tmp("onrails-dangling-preflight-");
  const dir = join(root, "project");
  const home = join(root, "home");
  put(dir, "docs/state.md", "# State\n");
  mkdirSync(join(home, ".onrails"), { recursive: true });
  symlinkSync(join(root, "missing"), join(home, ".onrails", "preflight"), "dir");
  const log = logger();
  const sys = { ...fakeSys({ answers: HEALTHY }), home };
  assert.equal(await main([dir, "--if-changed", "--record-local"], { sys, log, bases: [] }), 0);
  assert.doesNotMatch(log.text(), /Skipped the probes|Could not save/);
});
