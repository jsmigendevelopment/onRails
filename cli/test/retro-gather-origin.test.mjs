import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { findCommand } from "../src/system.mjs";
import { execFileSync, spawnSync } from "./child.mjs";
import { fake, safeEnv, tmp, unixOnly } from "./helpers.mjs";

const GATHER = fileURLToPath(new URL("../../.agents/skills/retro/scripts/retro-gather.mjs", import.meta.url));
const RETRO = new URL("../../.agents/skills/retro/", import.meta.url);
const WRITER = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/insights.mjs", import.meta.url));
const WINDOW = ["--since", "1d", "--now", "2026-11-29T00:00:00Z"];
const BASE = "2026-11-27T09:00:00Z";
const IN_WINDOW = "2026-11-28T09:00:00Z";
const ORIGIN = "refs/remotes/origin/";

function fixture() {
  const dir = tmp("onrails-retro-tracking-");
  const config = join(dir, "empty.gitconfig");
  writeFileSync(config, "");
  const env = (extra, bins = []) => {
    const isolated = safeEnv({}, { bins });
    for (const name of Object.keys(isolated)) {
      if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|CONFIG(_.*)?)$/i.test(name)) delete isolated[name];
    }
    return { ...isolated, HOME: dir, GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "", ...extra };
  };
  const gitAt = (args, extra) => execFileSync("git", args, { cwd: dir, env: env(extra), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const git = (...args) => gitAt(args);
  const commit = (at, subject) => {
    gitAt(["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "--quiet", "--allow-empty", "-m", subject],
      { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at });
    return git("rev-parse", "HEAD");
  };
  git("init", "--quiet", "--template=", "-b", "main");
  const base = commit(BASE, "base");

  const run = (args = [], { extra, bins } = {}) => spawnSync(process.execPath, [GATHER, "--scope", "run", ...WINDOW, ...args], {
    cwd: dir, env: env(extra, bins), encoding: "utf8", timeout: 15000, stdio: ["ignore", "pipe", "pipe"],
  });
  const record = (at, ...args) => execFileSync(process.execPath, [WRITER, "write", ...args], {
    cwd: dir, env: env({ ONRAILS_NOW: at }), stdio: ["ignore", "pipe", "pipe"],
  });
  return { dir, env, git, base, commit, run, record };
}

const subjects = (d) => d.commits.map((c) => c.subject);
const json = (out) => {
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
};

test("AC-1178-1: WHEN local main is behind the origin tracking ref THEN counts use origin and show how far behind", () => {
  const { git, base, commit, run } = fixture();
  git("switch", "--quiet", "-c", "release/trunk");
  commit("2026-11-27T12:00:00Z", "remote commit before the window");
  commit(IN_WINDOW, "first remote commit");
  git("update-ref", ORIGIN + "release/trunk", commit("2026-11-28T10:00:00Z", "second remote commit"));
  git("symbolic-ref", ORIGIN + "HEAD", ORIGIN + "release/trunk");
  git("update-ref", ORIGIN + "main", base);
  git("switch", "--quiet", "main");

  const plain = run();
  assert.equal(plain.status, 0, plain.stderr);
  assert.equal(plain.stderr, "");
  assert.match(plain.stdout, /^commits: 2 \[git log\]$/m);
  assert.match(plain.stdout, /^warning: .*behind by 3\b/m);
  const data = json(run(["--json"]));
  assert.equal(data.behind, 3);
  assert.deepEqual(subjects(data), ["second remote commit", "first remote commit"]);
  assert.equal(git("rev-parse", "HEAD"), base);
});

test("AC-1178-1: WHEN origin HEAD is missing or dangling THEN origin main precedes origin master", () => {
  const { git, base, commit, run } = fixture();
  const master = commit(IN_WINDOW, "from master");
  git("update-ref", ORIGIN + "master", master);
  git("update-ref", ORIGIN + "main", commit(IN_WINDOW, "from main"));
  git("symbolic-ref", ORIGIN + "HEAD", ORIGIN + "gone");
  git("reset", "--quiet", "--hard", base);
  assert.deepEqual(subjects(json(run(["--json"]))), ["from main", "from master"]);
  git("update-ref", "refs/heads/" + ORIGIN + "main", base);
  git("update-ref", "-d", ORIGIN + "main");
  assert.deepEqual(subjects(json(run(["--json"]))), ["from master"]);
});

test("AC-1178-1: WHEN a newer commit has an older committer date THEN it does not hide its in-window parent", () => {
  const { git, base, commit, run } = fixture();
  const parent = commit(IN_WINDOW, "in-window parent");
  commit(BASE, "older child");
  git("update-ref", ORIGIN + "main", commit("2026-11-29T00:00:00Z", "at the exclusive end"));
  git("reset", "--quiet", "--hard", base);

  const data = json(run(["--json"]));
  assert.equal(data.behind, 3);
  assert.deepEqual(data.commits.map((c) => c.sha), [parent]);
});

test("AC-1178-1: 600 later commits with 1 MiB subjects leave the historical count intact", () => {
  const { dir, git, commit, run } = fixture();
  const inWindow = commit(IN_WINDOW, "only in-window commit");
  const tree = git("rev-parse", "HEAD^{tree}");
  const hash = git("rev-parse", "--show-object-format");
  const after = Date.parse("2026-11-30T09:00:00Z") / 1000;
  const message = "x".repeat(1024 * 1024) + "\n";
  let tip = inWindow;
  // Write loose commit objects to avoid starting Git 600 times to build the fixture.
  for (let i = 0; i < 600; i++) {
    const person = `t <t@example.com> ${after} +0000`;
    const body = `tree ${tree}\nparent ${tip}\nauthor ${person}\ncommitter ${person}\n\n${message}`;
    const object = Buffer.from(`commit ${body.length}\0${body}`);
    tip = createHash(hash).update(object).digest("hex");
    const folder = join(dir, ".git", "objects", tip.slice(0, 2));
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, tip.slice(2)), deflateSync(object, { level: 1 }));
  }
  git("update-ref", ORIGIN + "main", tip);

  const out = run(["--json"]);
  const data = json(out);
  assert.equal(data.commitRef, ORIGIN + "main");
  assert.equal(data.behind, 600);
  assert.deepEqual(subjects(data), ["only in-window commit"]);
  const plain = run();
  assert.equal(plain.status, 0, plain.stderr);
  assert.match(plain.stdout, /^commits: 1 \[git log\]$/m);
});

test("AC-1178-1: both Git log paths bound the window and omit subjects for plain counts", unixOnly, () => {
  const { git, commit, run } = fixture();
  git("update-ref", ORIGIN + "main", commit(IN_WINDOW, "in-window commit"));
  const bin = tmp("onrails-retro-old-git-");
  const log = join(bin, "calls.log");
  const realGit = findCommand("git");
  assert.ok(realGit);
  fake(bin, "git", `#!/bin/sh
if [ "$1" = log ]; then
  printf '%s\\n' "$*" >> "$RETRO_TEST_GIT_LOG"
  case "$2" in --since-as-filter=*) exit 129 ;; esac
fi
exec "$RETRO_TEST_REAL_GIT" "$@"
`);
  const out = run([], { bins: [bin], extra: { RETRO_TEST_GIT_LOG: log, RETRO_TEST_REAL_GIT: realGit } });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^commits: 1 \[git log\]$/m);
  const calls = readFileSync(log, "utf8").trim().split("\n");
  assert.equal(calls.length, 2);
  for (const call of calls) assert.match(call, /--until=2026-11-29T00:00:00\.000Z .*--format=%H%x09%cI /);
});

function mergeList(dir, numbers) {
  const prs = join(dir, "prs.json");
  const pull = (number, mergedAt) => ({ number, createdAt: BASE, mergedAt });
  writeFileSync(prs, JSON.stringify([...numbers.map((n) => pull(n, IN_WINDOW)), pull(96, null), pull(97, BASE)]));
  return prs;
}

function review(record, at) {
  record(at, "review", "pr=10", `sha=${"a".repeat(40)}`, "round=1", "verdict=pass", "must=0", "nice=0");
}

test("AC-1178-2: WHEN merged PRs in the window have no review records THEN reports how many", () => {
  const { dir, git, commit, run, record } = fixture();
  git("update-ref", ORIGIN + "main", commit(IN_WINDOW, "merge"));
  const prs = mergeList(dir, [10, 11, 12]);
  review(record, BASE);
  record(IN_WINDOW, "job", "pr=12", "job=build", "outcome=finished");

  const plain = run(["--prs", prs]);
  assert.equal(plain.status, 0, plain.stderr);
  assert.match(plain.stdout, /^warning: records not landed: 2 PRs$/m);
  assert.match(plain.stdout, /^reviews: 0 \(/m);
  assert.equal(json(run(["--prs", prs, "--json"])).recordsNotLanded, 2);
});

for (const missing of ["reviews", "commits"]) {
  test(`AC-1178-2: warns when a merge has zero in-window ${missing} and no other warning applies`, () => {
    const { dir, git, base, commit, run, record } = fixture();
    git("update-ref", ORIGIN + "main", missing === "commits" ? base : commit(IN_WINDOW, "merge"));
    const prs = mergeList(dir, [10]);
    review(record, missing === "reviews" ? BASE : IN_WINDOW);

    const plain = run(["--prs", prs]);
    const warning = `warning: merged pull requests but no in-window ${missing}`;
    assert.equal(plain.status, 0, plain.stderr);
    assert.equal(plain.stderr, "");
    assert.match(plain.stdout, /^merged pull requests: 1\b/m);
    assert.match(plain.stdout, new RegExp(`^${missing}: 0\\b`, "m"));
    assert.deepEqual(plain.stdout.split("\n").filter((line) => line.startsWith("warning:")), [warning]);

    const out = run(["--prs", prs, "--json"]);
    const data = json(out);
    assert.equal(data.behind, 0);
    assert.equal(data.recordsNotLanded, 0);
    assert.equal(data.commits.length, missing === "commits" ? 0 : 1);
    assert.equal(data.insights.reviews.total, missing === "reviews" ? 0 : 1);
    assert.equal(out.stderr, warning + "\n");
  });
}

test("AC-1178-3: WHEN a fetch failed or there is no tracking ref THEN one warning accompanies local counts", () => {
  const { git, base, commit, run } = fixture();
  git("update-ref", ORIGIN + "main", commit(IN_WINDOW, "cached remote commit"));
  git("reset", "--quiet", "--hard", base);
  commit(IN_WINDOW, "local commit");

  const check = (args, reason) => {
    const plain = run(args);
    assert.equal(plain.status, 0, plain.stderr);
    assert.match(plain.stderr, /^warning: [^\n]+\n$/);
    assert.match(plain.stderr, reason);
    assert.match(plain.stdout, /^commits: 1 \[git log\]$/m);
    assert.doesNotMatch(plain.stdout, /behind by/);
    const out = run([...args, "--json"]);
    assert.equal(out.stderr, plain.stderr);
    const data = json(out);
    assert.equal(data.fetchFailed, args.includes("--fetch-failed"));
    assert.equal(data.commitRef, "HEAD");
    assert.equal(data.behind, null);
    assert.deepEqual(subjects(data), ["local commit"]);
  };
  check(["--fetch-failed"], /fetch origin.*failed/i);
  git("update-ref", "-d", ORIGIN + "main");
  check([], /no origin tracking ref/i);
  check(["--fetch-failed"], /fetch origin.*failed/i);
});

test("AC-1178-3: the skill times out stalled SSH and continues with local counts", unixOnly, () => {
  const { dir, env, git, base, commit, run } = fixture();
  git("remote", "add", "origin", "ssh://git@stalled.invalid/repo");
  git("update-ref", ORIGIN + "main", commit(IN_WINDOW, "cached remote commit"));
  git("reset", "--quiet", "--hard", base);
  commit(IN_WINDOW, "local commit");
  const bin = tmp("onrails-retro-ssh-");
  const log = join(bin, "ssh.log");
  fake(bin, "ssh", `#!/bin/sh
printf '%s\n' "$GIT_TERMINAL_PROMPT" "$*" > "$RETRO_TEST_SSH_LOG"
exec sleep 8
`);
  const clock = join(dir, "clock.cjs");
  writeFileSync(clock, `const set = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => set(fn, ms === 60_000 ? 400 : ms, ...args);
`);
  const instructions = readFileSync(new URL("SKILL.md", RETRO), "utf8");
  const step = instructions.split("\n").find((line) => /Run `(?:node .*retro-fetch\.mjs|git fetch origin)`/.test(line));
  assert.ok(step, "step 2 names the fetch command");
  const [cmd, ...args] = /Run `([^`]+)`/.exec(step)[1].split(" ");
  const fetchArgs = cmd === "node" ? ["--require", clock, fileURLToPath(new URL(`../../${args[0]}`, import.meta.url))] : args;
  const out = spawnSync(cmd === "node" ? process.execPath : cmd, fetchArgs, {
    cwd: dir, env: env({ GIT_ALLOW_PROTOCOL: "ssh", GIT_SSH_COMMAND: undefined, GIT_SSH: undefined, GIT_SSH_VARIANT: undefined,
      GIT_TERMINAL_PROMPT: "1", RETRO_TEST_SSH_LOG: log }, [bin]), encoding: "utf8", timeout: 5000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  assert.equal(out.error, undefined, "the skill command exits before the outer timeout");
  assert.equal(out.status, 1, out.stderr);
  assert.match(readFileSync(log, "utf8"), /^0\n-o BatchMode=yes\b/m);
  assert.match(step, /`--fetch-failed`/);
  const gathered = run(["--fetch-failed", "--json"]);
  assert.match(gathered.stderr, /^warning: git fetch origin failed\./);
  assert.deepEqual(subjects(json(gathered)), ["local commit"]);
});

test("AC-1178-3: an HTTPS credential challenge skips askpass and falls back to local HEAD", unixOnly, () => {
  const { dir, env, git, base, commit, run } = fixture();
  const origin = "https://credentials.invalid/repo";
  git("remote", "add", "origin", origin);
  git("update-ref", ORIGIN + "main", commit(IN_WINDOW, "cached remote commit"));
  git("reset", "--quiet", "--hard", base);
  commit(IN_WINDOW, "local commit");

  const bin = tmp("onrails-retro-https-");
  const askpass = join(bin, "askpass");
  const called = join(bin, "asked");
  const challenge = join(bin, "challenge");
  fake(bin, "askpass", `#!/bin/sh
printf '%s\\n' "$1" >> "$RETRO_ASKED"
printf '%s\\n' fixture-answer
`);
  git("config", "core.askPass", askpass);
  // Stand in for the HTTPS transport's 401 and let Git perform the credential lookup.
  fake(bin, "git-remote-https", `#!/bin/sh
{
  printf '%s\\n' "$2" "$GIT_TERMINAL_PROMPT" "$GIT_ASKPASS" "$SSH_ASKPASS"
  git config --get core.askPass
  git config --get credential.interactive
} > "$RETRO_CHALLENGE"
printf 'url=%s\\n\\n' "$2" | git credential fill
exit 1
`);
  const out = spawnSync(process.execPath, [fileURLToPath(new URL("scripts/retro-fetch.mjs", RETRO))], {
    cwd: dir, env: env({
      GIT_ALLOW_PROTOCOL: "https", GIT_EXEC_PATH: bin, GIT_TERMINAL_PROMPT: "1",
      GIT_ASKPASS: askpass, SSH_ASKPASS: askpass, RETRO_ASKED: called, RETRO_CHALLENGE: challenge,
    }), encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "pipe"],
  });
  assert.equal(out.error, undefined, "the credential challenge fails before the outer timeout");
  assert.equal(out.status, 1, out.stderr);
  assert.ok(existsSync(challenge), "Git ran the HTTPS transport");
  assert.equal(existsSync(called), false, "Git did not start the inherited askpass command");
  assert.equal(readFileSync(challenge, "utf8"), [origin, "0", "", "", "", "never", ""].join("\n"));
  const gathered = run(["--fetch-failed", "--json"]);
  assert.match(gathered.stderr, /^warning: git fetch origin failed\./);
  assert.deepEqual(subjects(json(gathered)), ["local commit"]);
});

test("AC-1178-4: WHEN the gatherer runs THEN it starts no git fetch and writes no refs", unixOnly, () => {
  const { dir, git, commit, run } = fixture();
  const tip = commit(IN_WINDOW, "local commit");
  const bin = tmp("onrails-retro-git-bin-");
  const log = join(bin, "calls.log");
  const realGit = findCommand("git");
  assert.ok(realGit);
  fake(bin, "git", `#!/bin/sh
printf '%s\n' "$*" >> "$RETRO_TEST_GIT_LOG"
for arg in "$@"; do
  case "$arg" in fetch|update-ref|ls-remote) exit 99 ;; esac
done
exec "$RETRO_TEST_REAL_GIT" "$@"
`);
  const opts = { bins: [bin], extra: { RETRO_TEST_GIT_LOG: log, RETRO_TEST_REAL_GIT: realGit } };
  const refs = () => git("for-each-ref", "--format=%(refname) %(objectname) %(symref)");
  git("init", "--quiet", "--template=", "--bare", join(dir, "origin"));
  git("remote", "add", "origin", join(dir, "origin"));
  git("update-ref", ORIGIN + "main", tip);
  git("symbolic-ref", ORIGIN + "HEAD", ORIGIN + "main");
  const before = refs();
  assert.equal(json(run(["--json"], opts)).behind, 0);
  assert.equal(refs(), before);

  git("remote", "remove", "origin");
  const local = refs();
  assert.deepEqual(subjects(json(run(["--json"], opts))), ["local commit"]);
  assert.equal(refs(), local);
  const calls = readFileSync(log, "utf8");
  assert.match(calls, /^log\b/m);
  assert.doesNotMatch(calls, /\b(?:fetch|update-ref|ls-remote)\b/);
});

test("AC-1178-4: --dir sets the working directory and Git still resolves an inherited relative GIT_DIR", () => {
  const caller = fixture();
  const workdir = fixture();
  const selected = fixture();
  workdir.commit(IN_WINDOW, "from the working directory");
  selected.commit(IN_WINDOW, "from GIT_DIR");
  const extra = { GIT_DIR: relative(workdir.dir, join(selected.dir, ".git")) };
  const data = json(caller.run(["--dir", workdir.dir, "--json"], { extra }));
  assert.deepEqual(subjects(data), ["from GIT_DIR"]);
});
