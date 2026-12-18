import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chmodSync, linkSync, readdirSync, readFileSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const path = ".agents/skills/routing/scripts/pm-roster.mjs";
const script = fileURLToPath(new URL(`../../${path}`, import.meta.url));
const roster = ".onrails/pm-roster.json";
const row = (priority) => ({ pm: randomUUID(), account: randomUUID(), channel: randomUUID(), priority });

function save(home, rows) {
  put(home, roster, JSON.stringify(rows));
  chmodSync(join(home, roster), 0o600);
}

function place(home, cwd, requests, file = script, git = {}) {
  const result = spawnSync(process.execPath, [file], {
    cwd, env: safeEnv({ HOME: home, USERPROFILE: home, ...git }), input: JSON.stringify(requests), encoding: "utf8",
  });
  if (result.error) throw result.error;
  return result;
}

function winners(result) {
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  return JSON.parse(result.stdout);
}

function refused(result, rows, reason) {
  assert.ok(result.status > 0, "expected placement to fail");
  assert.equal(result.stdout, "");
  assert.match(result.stderr, reason);
  for (const { pm, account, channel } of rows) {
    for (const value of [pm, account, channel]) assert.ok(!result.stderr.includes(value), "private detail in error");
  }
}

test("AC-2108-1: placement takes the PM's account and channel from the roster and refuses another account", () => {
  const home = tmp(), cwd = tmp();
  const other = row(1), assigned = row(2);
  const { pm, account, channel } = assigned;
  save(home, [other, assigned]);
  assert.deepEqual(winners(place(home, cwd, [{ pm }])), [{ pm, account, channel }]);
  assert.deepEqual(winners(place(home, cwd, [{ pm, account }])), [{ pm, account, channel }]);
  refused(place(home, cwd, [{ pm: other.pm }, { pm, account: other.account }]), [other, assigned], /account/i);
  refused(place(home, cwd, [{ pm: randomUUID() }]), [other, assigned], /roster/i);
  refused(place(home, cwd, [{ pm, channel: other.channel }]), [other, assigned], /requests/i);
});

test("AC-2108-1: ambiguous or malformed assignments fail without printing private rows", () => {
  const home = tmp(), cwd = tmp();
  const entry = row(1), other = { ...row(2), pm: entry.pm };
  save(home, [entry, other]);
  refused(place(home, cwd, [{ pm: entry.pm }]), [entry, other], /roster/i);
  const malformed = { ...entry, account: "z" + randomUUID().slice(0, 6) };
  put(home, roster, malformed.account + JSON.stringify(malformed));
  refused(place(home, cwd, [{ pm: entry.pm }]), [malformed], /roster/i);
});

for (const resource of ["machine", "checkSlot"]) {
  test(`AC-2108-2: the roster's higher priority wins a shared ${resource} in either request order`, () => {
    const home = tmp(), cwd = tmp();
    const lower = row(10), higher = row(2);
    const { pm, account, channel } = higher;
    save(home, [lower, higher]);
    const requests = [{ pm: lower.pm, [resource]: "shared" }, { pm, [resource]: "shared" }];
    for (const order of [requests, requests.toReversed()]) {
      assert.deepEqual(winners(place(home, cwd, order)), [{ pm, account, channel, [resource]: "shared" }]);
    }
  });
}

test("AC-2108-2: a PM losing a machine does not reserve its check slot, and tied requests keep their order", () => {
  const home = tmp(), cwd = tmp();
  const first = row(1), blocked = row(2), next = row(2), tied = row(2);
  save(home, [tied, next, blocked, first]);
  const result = place(home, cwd, [
    { pm: blocked.pm, machine: "shared", checkSlot: "check" },
    { pm: next.pm, checkSlot: "check" },
    { pm: tied.pm, checkSlot: "check" },
    { pm: first.pm, machine: "shared" },
  ]);
  assert.deepEqual(winners(result).map(({ pm }) => pm), [first.pm, next.pm]);
});

test("AC-2108-2: a missing or invalid priority cannot decide a placement", () => {
  const home = tmp(), cwd = tmp();
  for (const priority of [undefined, 0, 1.5, "1", Number.MAX_SAFE_INTEGER + 1]) {
    const bad = row(priority);
    save(home, [bad]);
    refused(place(home, cwd, [{ pm: bad.pm }]), [bad], /roster|priority/i);
  }
});

function checkout() {
  const cwd = tmp();
  const env = safeEnv({ HOME: cwd, USERPROFILE: cwd, GIT_CONFIG_NOSYSTEM: "1" });
  execFileSync("git", ["init", "-q", "--template="], { cwd, env });
  put(cwd, path, readFileSync(script, "utf8"));
  return cwd;
}

function assertPrivate(cwd, rows) {
  const details = rows.flatMap(({ pm, account, channel }) => [pm, account, channel]);
  for (const entry of readdirSync(cwd, { recursive: true, withFileTypes: true })) {
    const name = join(entry.parentPath, entry.name);
    assert.ok(!entry.isSymbolicLink(), name);
    const text = entry.isFile() ? readFileSync(name, "utf8") : "";
    for (const detail of details) {
      assert.ok(!name.includes(detail) && !text.includes(detail), "roster data leaked into the checkout");
    }
  }
}

test("AC-2108-3: the checkout contains no roster details after placing a PM from the private home file", () => {
  const cwd = checkout(), home = tmp();
  const selected = row(1), other = row(2);
  const { pm, account, channel } = selected;
  save(home, [selected, other]);
  assert.deepEqual(winners(place(home, cwd, [{ pm }], path)), [{ pm, account, channel }]);
  assertPrivate(cwd, [selected, other]);
});

test("AC-2108-3: a roster inside another repository is refused, even through a linked directory", () => {
  const cwd = checkout(), inside = join(checkout(), "nested");
  const entry = row(1);
  save(inside, [entry]);
  const linked = tmp(), worktree = tmp();
  symlinkSync(join(inside, ".onrails"), join(linked, ".onrails"), "junction");
  put(worktree, ".git", `gitdir: ${join(cwd, ".git")}\n`);
  save(worktree, [entry]);
  for (const home of [inside, linked, worktree]) {
    refused(place(home, cwd, [{ pm: entry.pm }]), [entry], /roster/i);
  }
});

test("AC-2108-3: a tracked roster is refused when the active worktree has external Git metadata", () => {
  const cwd = checkout(), home = tmp(), entry = row(1);
  save(home, [entry]);
  const git = { GIT_DIR: join(checkout(), ".git"), GIT_WORK_TREE: home };
  const env = safeEnv({ HOME: home, USERPROFILE: home, ...git });
  execFileSync("git", ["add", "--", roster], { cwd: home, env, encoding: "utf8" });
  assert.equal(execFileSync("git", ["ls-files", "--", roster], { cwd: home, env, encoding: "utf8" }).trim(), roster);
  refused(place(home, cwd, [{ pm: entry.pm }], path, git), [entry], /roster/i);
  assertPrivate(cwd, [entry]);
});

test("AC-2108-3: tracked rosters with discoverable external metadata are refused from another checkout", () => {
  const cwd = checkout(), home = tmp(), entry = row(1);
  const env = safeEnv({ HOME: home, USERPROFILE: home });
  execFileSync("git", ["init", "-q", "--template=", "--separate-git-dir", join(tmp(), "metadata")], { cwd: home, env, encoding: "utf8" });
  save(home, [entry]);
  execFileSync("git", ["add", "--", roster], { cwd: home, env, encoding: "utf8" });
  assert.equal(execFileSync("git", ["ls-files", "--", roster], { cwd: home, env, encoding: "utf8" }).trim(), roster);
  refused(place(home, cwd, [{ pm: entry.pm }]), [entry], /roster/i);
  assertPrivate(cwd, [entry]);
});

test("AC-2108-3: incomplete Git metadata at the home location fails closed", () => {
  const cwd = checkout(), home = tmp(), entry = row(1);
  put(home, ".git/config", "[core]\n\tbare = false\n");
  save(home, [entry]);
  refused(place(home, cwd, [{ pm: entry.pm }]), [entry], /roster/i);
});

test("AC-2108-3: Git's configured worktree is checked and an unverifiable worktree fails closed", () => {
  const cwd = checkout(), home = tmp(), outside = tmp(), entry = row(1);
  const { pm, account, channel } = entry;
  save(home, [entry]);
  save(outside, [entry]);
  const env = safeEnv({ HOME: home, USERPROFILE: home });
  execFileSync("git", ["config", "--local", "core.worktree", home], { cwd, env });
  refused(place(home, cwd, [{ pm }], path), [entry], /roster/i);
  refused(place(home, cwd, [{ pm }], path, { GIT_DIR: tmp() }), [entry], /roster/i);
  const git = { GIT_DIR: join(cwd, ".git"), GIT_WORK_TREE: tmp() };
  assert.deepEqual(winners(place(outside, cwd, [{ pm }], path, git)), [{ pm, account, channel }]);
  assertPrivate(cwd, [entry]);
});

test("AC-2108-3: placement checks both effective roots when Git contexts share metadata", () => {
  const cwd = checkout(), home = tmp(), override = tmp(), entry = row(1);
  const { pm } = entry;
  save(home, [entry]);
  const env = safeEnv({ HOME: home, USERPROFILE: home });
  const git = { GIT_DIR: ".git", GIT_WORK_TREE: override };
  const probe = (args, extra = {}) => execFileSync("git", args, { cwd, env: { ...env, ...extra }, encoding: "utf8" }).trim();
  probe(["config", "--local", "core.worktree", home]);
  assert.equal(probe(["rev-parse", "--absolute-git-dir"], git), probe(["rev-parse", "--absolute-git-dir"]));
  assert.equal(realpathSync(probe(["rev-parse", "--show-toplevel"], git)), realpathSync(override));
  assert.equal(realpathSync(probe(["rev-parse", "--show-toplevel"])), realpathSync(home));
  const registered = probe(["worktree", "list", "--porcelain"], git).split("\n")
    .filter((line) => line.startsWith("worktree ")).map((line) => realpathSync(line.slice("worktree ".length)));
  assert.ok(!registered.includes(realpathSync(home)));

  refused(place(home, cwd, [{ pm }], path, git), [entry], /outside every Git repository/i);
  assertPrivate(cwd, [entry]);
});

test("AC-2108-3: placement checks the installed checkout's configured root from another repository", () => {
  const cwd = checkout(), installed = checkout(), home = tmp(), outside = tmp(), entry = row(1);
  const { pm, account, channel } = entry;
  const file = join(installed, path);
  save(home, [entry]);
  save(outside, [entry]);
  const env = safeEnv({ HOME: home, USERPROFILE: home });
  execFileSync("git", ["config", "--local", "core.worktree", home], { cwd: installed, env });

  refused(place(home, cwd, [{ pm }], file), [entry], /outside every Git repository/i);
  assert.deepEqual(winners(place(outside, cwd, [{ pm }], file)), [{ pm, account, channel }]);

  execFileSync("git", ["config", "--local", "core.worktree", join(home, "missing")], { cwd: installed, env });
  refused(place(outside, cwd, [{ pm }], file), [entry], /outside every Git repository/i);
  assertPrivate(cwd, [entry]);
  assertPrivate(installed, [entry]);
});

test("AC-2108-3: the home file cannot be a hard link to a file in a checkout", () => {
  const home = tmp(), cwd = checkout(), entry = row(1);
  save(home, [entry]);
  linkSync(join(home, roster), join(cwd, "copy"));
  refused(place(home, cwd, [{ pm: entry.pm }]), [entry], /roster/i);
});

test("AC-2108-3: a world-readable roster is refused", { skip: process.platform === "win32" }, () => {
  const home = tmp(), entry = row(1);
  save(home, [entry]);
  chmodSync(join(home, roster), 0o644);
  refused(place(home, tmp(), [{ pm: entry.pm }]), [entry], /roster/i);
});
