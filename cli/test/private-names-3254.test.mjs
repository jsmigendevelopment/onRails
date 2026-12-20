import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { compile, describe, load, scan } from "../../.agents/skills/ask/scripts/private-names.mjs";
import { postedFields, tokenize, verdict } from "../../.agents/skills/ask/scripts/post-guard.mjs";
import { tmp } from "./helpers.mjs";

const ROOT = new URL("../../", import.meta.url);
const FIXTURE = JSON.parse(readFileSync(new URL("fixtures/private-names/seeded.json", import.meta.url), "utf8"));
const matcher = () => compile(FIXTURE.lists, { home: FIXTURE.home });
const env = (dir) => ({ ONRAILS_PRIVATE_NAMES_FILE: join(dir, "names.json") });

function listDir() {
  const dir = tmp("onrails-names-");
  writeFileSync(join(dir, "names.json"), JSON.stringify(FIXTURE.lists));
  return dir;
}

function repo(origin = "https://github.com/acme-fake/public-app.git") {
  const dir = tmp("onrails-post-");
  const git = (...args) => execFileSync("git", ["-C", dir, ...args], { stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.invalid");
  git("config", "user.name", "t");
  git("remote", "add", "origin", origin);
  return { dir, git };
}

const bash = (command, cwd) => ({ tool_name: "Bash", tool_input: { command }, cwd });

test("AC-3254-1: every seeded alias fixture is caught, by its kind, and every clean text passes", () => {
  const m = matcher();
  for (const seed of FIXTURE.seeds) {
    const hits = scan(m, seed.text, seed.where);
    assert.ok(hits.length > 0, `missed a ${seed.kind} seed in ${seed.where}`);
    assert.ok(hits.some((h) => h.kind === seed.kind), `${seed.where}: caught as ${hits.map((h) => h.kind)}`);
  }
  for (const text of FIXTURE.clean) assert.deepEqual(scan(m, text), [], `false hit: ${text}`);
});

test("AC-3254-1: a hit never repeats the name it caught", () => {
  const hits = scan(matcher(), "Bluefinch at casey.fixture@example.org", "body");
  const line = describe(hits);
  assert.match(line, /^2 private-name hit\(s\): name #1, email #1, in body$/);
  for (const term of Object.values(FIXTURE.lists).flat()) assert.ok(!line.toLowerCase().includes(term.toLowerCase()));
});

test("AC-3254-1: the list loads from its private file and the environment; a broken file fails closed", () => {
  const dir = listDir();
  const both = load({ env: { ...env(dir), ONRAILS_PRIVATE_NAMES: "Copperline, dana@example.net" }, home: "/root" });
  assert.ok(scan(both, "a copper-line test").length);
  assert.ok(scan(both, "dana@example.net").length);
  assert.ok(scan(both, "Oxbow Relay").length);
  assert.equal(load({ env: { ONRAILS_PRIVATE_NAMES_FILE: join(dir, "none.json") }, home: "/root" }).terms.length, 0);
  writeFileSync(join(dir, "names.json"), "{ not json");
  assert.throws(() => load({ env: env(dir), home: "/root" }), /could not be read or parsed/);
  assert.equal(compile({ names: ["ab", " ", 7] }).skipped, 3, "too short or not text: skipped, never a match-all");
});

test("AC-3254-2: a scan takes under 1 ms at p95, for 100 aliases over a 2,000-character post", () => {
  const names = Array.from({ length: 100 }, (_, i) => `Fixturealias${i}x`);
  const m = compile({ names, emails: ["casey.fixture@example.org"], paths: ["/srv/fixture-private"] }, { home: FIXTURE.home });
  const words = "the build passed and the review asked for one more test before merge ".repeat(30).slice(0, 2000);
  const times = [];
  for (let i = 0; i < 1200; i++) {
    const text = `${words} ${i}`;
    const start = process.hrtime.bigint();
    scan(m, text, "body");
    times.push(Number(process.hrtime.bigint() - start) / 1e6);
  }
  const warm = times.slice(200).sort((a, b) => a - b);
  const p95 = warm[Math.floor(warm.length * 0.95)];
  assert.ok(p95 < 1, `p95 ${p95.toFixed(3)} ms`);
});

test("AC-3254-3: the guard refuses a public gh post holding a private name, in its words, files or heredoc", () => {
  const names = listDir();
  const { dir } = repo();
  writeFileSync(join(dir, "body.md"), "Ships with ![QuartzHarbor](x.png)\n");
  const refused = [
    "gh api repos/acme-fake/public-app/issues/1/comments -f body='Bluefinch is done'",
    "gh api repos/acme-fake/public-app/issues/1/comments -F body=@body.md",
    'gh api -X POST repos/acme-fake/public-app/pulls -f title=x -f body="$(cat body.md)"',
    "gh pr create --title t --body-file body.md",
    "cat body.md | gh api repos/acme-fake/public-app/issues/1/comments --input -",
    "gh api repos/acme-fake/public-app/issues/1/comments -F body=@- <<'EOF'\nsee /srv/fixture-private/a\nEOF",
    `gh api -X PUT repos/acme-fake/public-app/contents/a.md -f content=${Buffer.from("notes on oxbow relay").toString("base64")}`,
    "curl -s -X POST https://api.github.com/repos/acme-fake/public-app/issues -d '{\"title\":\"tangerine vault\"}'",
  ];
  for (const command of refused) {
    const why = verdict(bash(command, dir), { env: env(names), home: "/root" });
    assert.match(why ?? "", /^blocked private-name: this public post has \d+ private-name hit/, command);
  }
});

test("AC-3254-3: the guard lets clean posts, reads, local commands and private-repo posts through", () => {
  const names = listDir();
  const { dir } = repo();
  const allowed = [
    "gh api repos/acme-fake/public-app/issues/1/comments -f body='all green'",
    "gh api repos/acme-fake/public-app/issues/1 --jq .title",
    "gh api 'search/issues?q=Bluefinch'",
    "grep -r Bluefinch . && git status",
    "gh api repos/acme-fake/tangerine-vault/issues/1/comments -f body='Bluefinch is done'",
    "gh issue comment 3 -R acme-fake/tangerine-vault --body 'Oxbow Relay'",
  ];
  for (const command of allowed) assert.equal(verdict(bash(command, dir), { env: env(names), home: "/root" }), null, command);
  assert.equal(verdict(bash("gh api repos/a/b/issues -f body=Bluefinch", dir), { env: {}, home: "/root" }), null, "no list, no-op");
});

test("AC-3254-3: a git push to a public remote is refused when an unpushed commit adds a private name", () => {
  const names = listDir();
  const { dir, git } = repo();
  writeFileSync(join(dir, "a.md"), "clean\n");
  git("add", "a.md");
  git("commit", "-q", "-m", "first");
  const opts = { env: env(names), home: "/root" };
  assert.equal(verdict(bash("git push -u origin main", dir), opts), null);
  writeFileSync(join(dir, "oxbow-relay.md"), "x\n");
  git("add", ".");
  git("commit", "-q", "-m", "second");
  assert.match(verdict(bash("git push -u origin main", dir), opts) ?? "", /in commit [0-9a-f]+/);
  const elsewhere = tmp("onrails-cwd-");
  assert.match(verdict(bash(`cd ${dir} && git push origin main`, elsewhere), opts) ?? "", /^blocked private-name/, "after cd");
  assert.match(verdict(bash(`git -C ${dir} push origin main`, elsewhere), opts) ?? "", /^blocked private-name/, "with -C");
  const priv = repo("git@github.com:acme-fake/tangerine-vault.git");
  writeFileSync(join(priv.dir, "b.md"), "Bluefinch\n");
  priv.git("add", ".");
  priv.git("commit", "-q", "-m", "Bluefinch");
  assert.equal(verdict(bash("git push origin main", priv.dir), opts), null, "a private remote may hold it");
});

test("AC-3254-3: the command reader keeps quotes, substitutions and heredocs whole", () => {
  const parsed = tokenize("FOO=1 gh api x -f body=\"a $(cat b.md) c\" && echo 'd;e' | cat <<EOF\nbody line\nEOF");
  assert.deepEqual(parsed.segments.map((s) => s.words), [["FOO=1", "gh", "api", "x", "-f", "body=a $(cat b.md) c"], ["echo", "d;e"], ["cat"]]);
  assert.deepEqual(parsed.heredocs, ["body line"]);
  assert.equal(tokenize("gh api 'unclosed"), null);
  assert.deepEqual(postedFields("gh api x -f body='unclosed"), [["gh api x -f body='unclosed", "command"]], "unreadable: scan it all");
});

test("AC-3254-3: Claude Code and Codex run the post guard on every Bash call, and the CLI exits 1 on a hit", () => {
  for (const prefix of ["", "cli/kit/files/core/", "plugin/cli/kit/files/core/"]) {
    for (const config of [".claude/settings.json", ".codex/hooks.json"]) {
      let text;
      try { text = readFileSync(new URL(prefix + config, ROOT), "utf8"); } catch { continue; }
      const bashGroup = JSON.parse(text).hooks.PreToolUse.find(({ matcher }) => matcher === "Bash");
      const hook = bashGroup.hooks.find(({ command }) => command.includes(".agents/skills/ask/scripts/post-guard.mjs"));
      assert.ok(hook, prefix + config);
      assert.notEqual(hook.async, true);
    }
  }
  const names = listDir();
  const cli = fileURLToPath(new URL(".agents/skills/ask/scripts/private-names.mjs", ROOT));
  const run = (input) => spawnSync(process.execPath, [cli, "scan"], { input, encoding: "utf8", env: { ...process.env, ...env(names), HOME: "/root" } });
  assert.equal(run("all clean").status, 0);
  const hit = run("Bluefinch");
  assert.equal(hit.status, 1);
  assert.doesNotMatch(hit.stderr, /bluefinch/i);
});
