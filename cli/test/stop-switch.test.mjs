// Tests for stop-switch.mjs and its use in overlap.mjs and gate.mjs (#1345). Every repo is a temp git repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { fakeGh, put, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { coordinateText } from "./coordinate-text.mjs";

const SKILLS = fileURLToPath(new URL("../../.agents/skills/", import.meta.url));
const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const SCRIPTS = ".agents/skills/coordinate/scripts";
const SHA = "a".repeat(40);
const GIT_ENV = {
  GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.invalid",
  GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.invalid",
};
const stack = (loop, level = "full") => `# Stack\n\n- **Level:** ${level}\n${loop === null ? "" : `- **Loop:** ${loop}\n`}`;
const sh = (cmd, args, cwd, extra = {}) => spawnSync(cmd, args, { cwd, encoding: "utf8", env: safeEnv({ ...GIT_ENV, ...extra }) });
const git = (cwd, ...args) => {
  const r = sh("git", args, cwd);
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

/** A committed temp repo holding the coordinate scripts (and, with `all`, every skill, so overlap and gate import). */
function repo({ stackText = stack("on"), all = false } = {}) {
  const dir = tmp("onrails-stop-");
  git(dir, "init", "-q", "-b", "main");
  if (all) cpSync(SKILLS, join(dir, ".agents/skills"), { recursive: true });
  else put(dir, `${SCRIPTS}/stop-switch.mjs`, read(`${SCRIPTS}/stop-switch.mjs`));
  if (stackText !== null) put(dir, "docs/stack.md", stackText);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "init");
  return dir;
}
const script = (dir, name) => join(dir, SCRIPTS, name);
const cli = (dir, ...args) => sh(process.execPath, [script(dir, "stop-switch.mjs"), ...args], dir);
const marker = (dir) => join(git(dir, "rev-parse", "--path-format=absolute", "--git-common-dir"), "onrails-stop");

function overlap(dir) {
  const fake = fakeGh(tmp("onrails-gh-"), {});
  // fakeGh's env is already safe and names its fake: passing it back through safeEnv() is refused (#1479).
  const env = { ...fake.env, ...GIT_ENV };
  const r = spawnSync(process.execPath, [script(dir, "overlap.mjs"), "7", "--in-flight", "", "--repo", "acme/app"], { cwd: dir, encoding: "utf8", env });
  return { ...r, calls: fake.calls() };
}
function gate(dir, ...args) {
  const parent = tmp("onrails-gate-parent-");
  const r = sh(process.execPath, [script(dir, "gate.mjs"), ...args], dir, { ONRAILS_GATE_DIR: parent });
  return { ...r, parentEntries: readdirSync(parent) };
}

test("AC-1345-1: Loop off stops overlap.mjs with exit 3 before any GitHub call", unixOnly, () => {
  const dir = repo({ stackText: stack("off"), all: true });
  assert.equal(cli(dir, "check").status, 3);
  const r = overlap(dir);
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stderr, /^Loop stopped: .*Start nothing\.\n$/);
  assert.equal(r.calls, "");
});

test("AC-1345-2: the marker stops gate.mjs with exit 3, GATE STOPPED, no GATE FAIL and no checkout", unixOnly, () => {
  const dir = repo({ all: true });
  assert.equal(cli(dir, "set", "test").status, 0);
  const r = gate(dir, SHA);
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stdout, new RegExp(`^GATE STOPPED ${SHA} .*\\n$`));
  assert.doesNotMatch(r.stdout + r.stderr, /GATE FAIL/);
  assert.deepEqual(r.parentEntries, []);
});

test("AC-1345-3: a missing docs/stack.md stops the check, overlap.mjs and gate.mjs", unixOnly, () => {
  const dir = repo({ stackText: null, all: true });
  assert.equal(cli(dir, "check").status, 3);
  assert.equal(overlap(dir).status, 3);
  const r = gate(dir, SHA);
  assert.equal(r.status, 3);
  assert.match(r.stdout, /^GATE STOPPED /);
});

test("AC-1345-3: an unreadable docs/stack.md stops the check", { skip: process.getuid?.() === 0 ? "root reads any file" : false }, () => {
  const dir = repo();
  chmodSync(join(dir, "docs/stack.md"), 0o000);
  assert.equal(cli(dir, "check").status, 3);
});

test("AC-1345-3: a marker path that can't be checked stops the check", { skip: process.getuid?.() === 0 ? "root ignores modes" : false }, () => {
  const dir = repo();
  const gitDir = join(dir, ".git");
  chmodSync(gitDir, 0o600); // no search bit: the marker can't be looked up, and git can't run either
  try {
    assert.equal(cli(dir, "check").status, 3);
  } finally {
    chmodSync(gitDir, 0o700);
  }
});

test("AC-1345-4: hands-on with no Loop line is stopped; full, recommended and custom are running", () => {
  assert.equal(cli(repo({ stackText: stack(null, "hands-on") }), "check").status, 3);
  for (const level of ["full", "recommended", "custom"]) assert.equal(cli(repo({ stackText: stack(null, level) }), "check").status, 0, level);
  assert.equal(cli(repo({ stackText: stack("on", "hands-on") }), "check").status, 0, "a Loop line decides");
});

test("AC-1345-4: an unknown Loop value, or one Loop line off among several, is stopped", () => {
  assert.equal(cli(repo({ stackText: stack("maybe") }), "check").status, 3);
  assert.equal(cli(repo({ stackText: `${stack("on")}- **Loop:** off\n` }), "check").status, 3);
});

test("AC-1345-5: set in a linked worktree stops the main checkout; git status shows no new file in either", unixOnly, () => {
  const main = repo();
  const linked = join(tmp("onrails-linked-"), "wt");
  git(main, "worktree", "add", "-q", "--detach", linked);
  assert.equal(cli(main, "check").status, 0);
  assert.equal(cli(linked, "set", "from the worktree").status, 0);
  assert.equal(cli(main, "check").status, 3);
  assert.match(readFileSync(marker(main), "utf8"), /^stopped \d{4}-\d\d-\d\dT.*from the worktree\n$/);
  assert.equal(git(main, "status", "--porcelain"), "");
  assert.equal(git(linked, "status", "--porcelain"), "");
});

test("AC-1345-6: Loop off with --person-asked runs the gate; the marker still stops it", unixOnly, () => {
  const dir = repo({ stackText: stack("off"), all: true });
  assert.match(gate(dir, SHA).stdout, /^GATE STOPPED /);
  // The gate parent /tmp is refused, which proves the run went past the stop check without any checkout.
  const asked = sh(process.execPath, [script(dir, "gate.mjs"), SHA, "--person-asked"], dir, { ONRAILS_GATE_DIR: "/tmp" });
  assert.match(asked.stderr, /running because the person asked/);
  assert.match(asked.stdout, /^GATE FAIL .*gate parent must be outside \/tmp/);
  assert.equal(asked.status, 1);
  cli(dir, "set");
  const blocked = gate(dir, SHA, "--person-asked");
  assert.equal(blocked.status, 3);
  assert.match(blocked.stdout, /^GATE STOPPED /);
});

test("AC-1345-7: set then clear with Loop on returns to running; clear with nothing set is fine; set keeps the first marker", () => {
  const dir = repo();
  assert.equal(cli(dir, "set", "first").status, 0);
  assert.match(cli(dir, "set", "second").stdout, /already set/);
  assert.match(readFileSync(marker(dir), "utf8"), /first/);
  assert.equal(cli(dir, "check").status, 3);
  assert.equal(cli(dir, "clear").status, 0);
  assert.equal(cli(dir, "check").status, 0);
  assert.equal(cli(dir, "clear").status, 0);
  assert.equal(existsSync(marker(dir)), false);
});

test("AC-1345-7: Loop on and no marker leaves the gate usage check as before", unixOnly, () => {
  const dir = repo({ all: true });
  const r = gate(dir, "nope");
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^GATE FAIL - usage: gate\.mjs <sha>\n$/);
  assert.match(gate(dir, SHA, "--other").stdout, /^GATE FAIL .* usage: gate\.mjs <sha>\n$/);
});

test("AC-1345-8: ask names set, coordinate names clear, and exit 3 is described in steps 2 and 6.1", () => {
  const ask = read(".agents/skills/ask/SKILL.md");
  const coordinate = coordinateText();
  const stopRow = ask.split("\n").find((line) => line.startsWith('| "stop"'));
  assert.match(stopRow, /stop-switch\.mjs set/);
  const restart = coordinate.split("\n").find((line) => line.includes("**After a restart**"));
  assert.match(restart, /stop-switch\.mjs clear/);
  // clear is tied to the person's own go only; a supervisor restart never runs it and is cancelled on exit 3.
  assert.equal(restart.split("stop-switch.mjs clear").length - 1, 1, "clear is named once");
  assert.match(restart, /stop-switch\.mjs clear` runs only on the person's own go, in their own words in chat/);
  assert.match(restart, /Never run it on a supervisor `restart`: a restart has no person in it/);
  assert.doesNotMatch(restart, /before you pick new work, run/, "no clear before the resume note");
  assert.match(restart, /supervisor `restart` while the marker is set gets exit 3 from `overlap\.mjs`: report it, arm nothing, and cancel that supervisor/);
  assert.match(coordinate, /a supervisor `restart` never clears it: cancel that supervisor/);
  assert.match(coordinate, /\*\*Exit 3 is a stop\*\*[^\n]*overlap\.mjs[^\n]*exits 3/);
  assert.match(coordinate, /GATE STOPPED[^\n]*exit 3|exit 3[^\n]*GATE STOPPED/);
  assert.match(coordinate, /Start nothing, merge nothing/);
});

// Threat list: each known attack must fail closed.
test("threat: the marker as a dangling link, an empty folder, or a file all stop the check and the gate", unixOnly, () => {
  for (const make of [
    (path) => symlinkSync(join(dirname(path), "no-such-target"), path),
    (path) => mkdirSync(path),
    (path) => writeFileSync(path, ""),
  ]) {
    const dir = repo({ all: true });
    make(marker(dir));
    assert.equal(cli(dir, "check").status, 3);
    const r = gate(dir, SHA, "--person-asked");
    assert.equal(r.status, 3);
    assert.match(r.stdout, /^GATE STOPPED /);
    assert.equal(overlap(dir).status, 3);
    assert.equal(cli(dir, "clear").status, 0, "clear removes it, whatever it is");
    assert.equal(cli(dir, "check").status, 0);
  }
});

test("threat: docs/stack.md as a link is never trusted, dangling or to a file that says Loop on", unixOnly, () => {
  const dangling = repo({ stackText: null });
  mkdirSync(join(dangling, "docs"));
  symlinkSync("elsewhere.md", join(dangling, "docs/stack.md"));
  assert.equal(cli(dangling, "check").status, 3);
  const live = repo({ stackText: null });
  mkdirSync(join(live, "docs"));
  writeFileSync(join(live, "docs/real.md"), stack("on"));
  symlinkSync("real.md", join(live, "docs/stack.md"));
  assert.equal(cli(live, "check").status, 3);
  const folder = repo({ stackText: null });
  const other = tmp("onrails-docs-");
  put(other, "stack.md", stack("on"));
  symlinkSync(other, join(folder, "docs"));
  assert.equal(cli(folder, "check").status, 3);
});

test("threat: Loop off, --person-asked and the marker together still exit 3; a repeated flag is no help", unixOnly, () => {
  const dir = repo({ stackText: stack("off"), all: true });
  cli(dir, "set");
  const r = gate(dir, SHA, "--person-asked", "--person-asked");
  assert.equal(r.status, 3);
  assert.match(r.stdout, /^GATE STOPPED /);
});

test("threat: a checkout whose stack says Loop on is still stopped by the shared marker", unixOnly, () => {
  const main = repo({ stackText: stack("off") });
  const branch = join(tmp("onrails-branch-"), "wt");
  git(main, "worktree", "add", "-q", "-b", "turn-on", branch);
  put(branch, "docs/stack.md", stack("on"));
  assert.equal(cli(branch, "check").status, 0, "the branch's own stack says on");
  cli(main, "set");
  assert.equal(cli(branch, "check").status, 3);
});
