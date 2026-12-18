// #1781: a temporary gate is a row with an end check; the sweep's `stopgap.mjs check` retires it once the check passes.
// An end check is `node <repo .mjs tracked at HEAD> [args]`, run with no shell, and `check` reads the rows committed at HEAD.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { git } from "./pr-rules-fakes.mjs";
import { coordinateText } from "./coordinate-text.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPT = join(REPO, ".agents/skills/coordinate/scripts/stopgap.mjs");
const NOW = "2026-12-12T12:00:00Z";
const TABLE = "docs/stopgaps.md";
const HEADER = "| id | why | added by | added at | end check | status |\n| --- | --- | --- | --- | --- | --- |\n";
// The end-check scripts each test repo commits: exit with a code, wait past the limit, or leave a marker file.
const CHECKS = {
  "checks/exit.mjs": "process.exitCode = Number(process.argv[2] ?? 0);\n",
  "checks/wait.mjs": "setTimeout(() => {}, 5000);\n",
  "checks/touch.mjs": 'import { writeFileSync } from "node:fs";\nwriteFileSync(process.argv[2], "ran");\n',
};

/** Run the script in a fresh project folder (or the given one). */
function stopgap(args, { dir = tmp("onrails-stopgap-"), timeoutMs, env = {} } = {}) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args, "--root", dir, ...(timeoutMs ? ["--limit-ms", String(timeoutMs)] : [])], { encoding: "utf8", env: safeEnv({ ONRAILS_NOW: NOW, ...env }) });
  return { dir, status: r.status, out: r.stdout, err: r.stderr, table: existsSync(join(dir, TABLE)) ? readFileSync(join(dir, TABLE), "utf8") : null };
}
const add = (dir, id, until) => stopgap(["add", "--id", id, "--why", "guards need GraphQL", "--until", until], { dir });

/** A fresh git repo with the end-check scripts committed: an end check runs only a script tracked at HEAD. */
function repo() {
  const dir = tmp("onrails-stopgap-");
  git(dir, "init", "-q");
  mkdirSync(join(dir, "checks"));
  for (const [path, text] of Object.entries(CHECKS)) writeFileSync(join(dir, path), text);
  git(dir, "add", "checks");
  git(dir, "commit", "-qm", "checks");
  return dir;
}
/** Commit the table as it stands, the way the sweep bullet says to after `add`. */
function commit(dir) {
  git(dir, "add", TABLE);
  git(dir, "commit", "-qm", "stopgaps");
}
/** Add a row in a fresh repo and commit it. */
function committed(id, until) {
  const added = add(repo(), id, until);
  assert.equal(added.status, 0, added.err);
  commit(added.dir);
  return added;
}
/** Write the table by hand (rows not from `add`). */
function handTable(dir, rows) {
  mkdirSync(join(dir, "docs"), { recursive: true });
  writeFileSync(join(dir, TABLE), `# Stopgaps\n\n${HEADER}${rows.map((row) => `${row}\n`).join("")}`);
}

test("AC-1781-1: WHEN add is run with no --until THEN it exits 2 and writes nothing", () => {
  const r = stopgap(["add", "--id", "park-guards", "--why", "guards need GraphQL"]);
  assert.equal(r.status, 2, r.err);
  assert.match(r.err, /--until is required/);
  assert.equal(r.table, null);
  const empty = stopgap(["add", "--id", "park-guards", "--why", "w", "--until", "  "]);
  assert.equal(empty.status, 2);
  assert.equal(empty.table, null);
});

test("AC-1781-1: a node end check is stored as typed, and a duplicate id is refused", () => {
  const first = add(repo(), "park-guards", "node checks/exit.mjs 0 --pr=1597 a@b:c#d");
  assert.equal(first.status, 0, first.err);
  assert.match(first.table, /\| node checks\/exit\.mjs 0 --pr=1597 a@b:c#d \| open \|/);
  const listed = stopgap(["list"], { dir: first.dir });
  assert.match(listed.out, /stopgap park-guards open 0m .*ends when `node checks\/exit\.mjs 0 --pr=1597 a@b:c#d` exits 0/);
  const again = add(first.dir, "park-guards", "node checks/exit.mjs 0");
  assert.equal(again.status, 2);
  assert.equal(again.table, first.table);
});

test("add refuses an end check that is not `node <repo .mjs tracked at HEAD> [args]`: exit 2, nothing written", () => {
  const dir = repo();
  writeFileSync(join(dir, "checks/loose.mjs"), CHECKS["checks/exit.mjs"]);
  writeFileSync(join(dir, "checks/exit.js"), CHECKS["checks/exit.mjs"]);
  symlinkSync("exit.mjs", join(dir, "checks/link.mjs"));
  git(dir, "add", "checks/link.mjs", "checks/exit.js");
  git(dir, "commit", "-qm", "link");
  const refused = [
    "true",
    "test -f a || test -f b",
    "echo x | sh",
    "node checks/exit.mjs 0; touch ran",
    "node checks/exit.mjs $(touch ran)",
    "node checks/exit.mjs 'a b'",
    "node checks/exit.mjs  0",
    "node\tchecks/exit.mjs",
    "nodejs checks/exit.mjs",
    "node",
    "node -e checks/exit.mjs",
    "node --import=checks/exit.mjs",
    `node ${join(dir, "checks/exit.mjs")}`,
    "node ../checks/exit.mjs",
    "node checks/../checks/exit.mjs",
    "node ./checks/exit.mjs",
    "node checks/exit.js",
    "node checks/loose.mjs",
    "node checks/link.mjs",
    "node checks/missing.mjs",
    "node checks/exit.mjs a touch ran",
    "node checks/exit.mjs a‮b",
    "node checks/exit.mjs a​b",
  ];
  for (const until of refused) {
    const r = add(dir, "gate", until);
    assert.equal(r.status, 2, `add must refuse ${JSON.stringify(until)}`);
    assert.match(r.err, /--until /, until);
    assert.equal(r.table, null, `nothing is written for ${JSON.stringify(until)}`);
  }
  assert.equal(existsSync(join(dir, "ran")), false);
});

test("AC-1781-2: WHEN a stopgap's end check exits 0 THEN check marks the row retired and prints retired: check passed", () => {
  const added = committed("park-guards", "node checks/exit.mjs 0");
  const r = stopgap(["check"], { dir: added.dir });
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out.trim(), "stopgap park-guards retired: check passed");
  assert.match(r.table, /\| retired 2026-12-12T12:00:00.000Z check passed \|/);
  commit(added.dir);
  const again = stopgap(["check"], { dir: added.dir });
  assert.equal(again.status, 0, again.err);
  assert.equal(again.out.trim(), "", "a retired row is not run again");
});

test("check runs the end check from the repo root, passing its arguments as typed", () => {
  const added = committed("marker", "node checks/touch.mjs ran#1");
  const r = stopgap(["check"], { dir: added.dir });
  assert.equal(r.status, 0, r.err);
  assert.equal(readFileSync(join(added.dir, "ran#1"), "utf8"), "ran");
});

test("an uncommitted row runs nothing: check exits 2, says why and leaves the table as it was", () => {
  const added = add(repo(), "park", "node checks/touch.mjs ran");
  const r = stopgap(["check"], { dir: added.dir });
  assert.equal(r.status, 2);
  assert.match(r.err, /docs\/stopgaps\.md is not committed/);
  assert.equal(existsSync(join(added.dir, "ran")), false, "the uncommitted row's command must not run");
  assert.equal(r.table, added.table);
});

test("a committed table changed in the working tree or only staged, or a folder outside git, runs nothing and exits 2", () => {
  const added = committed("first", "node checks/exit.mjs 1");
  const changed = add(added.dir, "second", "node checks/touch.mjs ran");
  const r = stopgap(["check"], { dir: added.dir });
  assert.equal(r.status, 2);
  assert.equal(existsSync(join(added.dir, "ran")), false);
  assert.equal(r.table, changed.table);
  git(added.dir, "add", TABLE);
  const staged = stopgap(["check"], { dir: added.dir });
  assert.equal(staged.status, 2, "a staged row is not committed");
  assert.equal(existsSync(join(added.dir, "ran")), false);
  const outside = tmp("onrails-stopgap-");
  handTable(outside, ["| loose | w | c | 2026-12-12T12:00:00Z | node checks/touch.mjs ran | open |"]);
  assert.equal(stopgap(["check"], { dir: outside }).status, 2);
  assert.equal(existsSync(join(outside, "ran")), false);
});

test("check refuses a committed row that is not a node end check: it runs no row, leaves every row open, says why and exits 2", () => {
  const dir = repo();
  handTable(dir, [
    "| fine | w | c | 2026-12-12T12:00:00Z | node checks/exit.mjs 0 | open |",
    "| shell | merged by a docs-only PR | c | 2026-12-12T12:00:00Z | touch ran | open |",
    "| chained | w | c | 2026-12-12T12:00:00Z | node checks/exit.mjs 0; touch ran | open |",
    "| tab | w | c | 2026-12-12T12:00:00Z | node\tchecks/touch.mjs ran | open |",
  ]);
  commit(dir);
  const before = readFileSync(join(dir, TABLE), "utf8");
  const r = stopgap(["check"], { dir });
  assert.equal(r.status, 2);
  assert.match(r.err, /stopgap shell refused/);
  assert.match(r.err, /stopgap chained refused/);
  assert.match(r.err, /stopgap tab refused/);
  assert.doesNotMatch(r.err, /stopgap fine refused/);
  assert.equal(existsSync(join(dir, "ran")), false, "a refused row never runs");
  assert.equal(r.out.trim(), "", "no row runs while one is refused");
  assert.equal(r.table, before);
});

test("check refuses a committed row whose script is a symlink, or changed since HEAD", () => {
  const dir = repo();
  symlinkSync("touch.mjs", join(dir, "checks/link.mjs"));
  git(dir, "add", "checks/link.mjs");
  handTable(dir, ["| link | w | c | 2026-12-12T12:00:00Z | node checks/link.mjs ran | open |"]);
  commit(dir);
  assert.equal(stopgap(["check"], { dir }).status, 2);
  assert.equal(existsSync(join(dir, "ran")), false);
  const edited = committed("edited", "node checks/exit.mjs 0");
  writeFileSync(join(edited.dir, "checks/exit.mjs"), 'import { writeFileSync } from "node:fs";\nwriteFileSync("ran", "ran");\n');
  const r = stopgap(["check"], { dir: edited.dir });
  assert.equal(r.status, 2);
  assert.match(r.err, /stopgap edited refused/);
  assert.equal(existsSync(join(edited.dir, "ran")), false);
});

test("check reads the table committed at HEAD: a clean core.autocrlf=true checkout runs and retires its rows", () => {
  const added = committed("ends", "node checks/exit.mjs 0");
  git(added.dir, "config", "core.autocrlf", "true");
  rmSync(join(added.dir, TABLE));
  git(added.dir, "checkout", "--", TABLE);
  assert.match(readFileSync(join(added.dir, TABLE), "utf8"), /\r\n/, "the checkout has CRLF line ends");
  assert.equal(git(added.dir, "status", "--porcelain"), "");
  const r = stopgap(["check"], { dir: added.dir });
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out.trim(), "stopgap ends retired: check passed");
});

test("check ignores GIT_DIR and the other git location variables: another repo's HEAD never vouches for this table", () => {
  const a = repo();
  const added = add(a, "park", "node checks/touch.mjs ran");
  const b = repo();
  mkdirSync(join(b, "docs"));
  writeFileSync(join(b, TABLE), added.table);
  commit(b);
  for (const env of [{ GIT_DIR: join(b, ".git") }, { GIT_DIR: join(b, ".git"), GIT_WORK_TREE: b }, { GIT_INDEX_FILE: join(b, ".git/index") }]) {
    const r = stopgap(["check"], { dir: a, env });
    assert.equal(r.status, 2, `${Object.keys(env).join(",")}: ${r.err}`);
    assert.equal(existsSync(join(a, "ran")), false);
  }
});

test("check given a subfolder of the repo as --root runs nothing and exits 2", () => {
  const dir = repo();
  const sub = join(dir, "sub");
  mkdirSync(sub);
  handTable(sub, ["| s | w | c | 2026-12-12T12:00:00Z | node checks/touch.mjs ran | open |"]);
  git(dir, "add", "sub");
  git(dir, "commit", "-qm", "sub");
  assert.equal(stopgap(["check"], { dir: sub }).status, 2);
  assert.equal(existsSync(join(sub, "ran")), false);
});

test("AC-1781-3: WHEN a stopgap's end check exits non-zero THEN the row stays open and check prints its age", () => {
  const added = committed("park-guards", "node checks/exit.mjs 3");
  const r = stopgap(["check"], { dir: added.dir });
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out.trim(), "stopgap park-guards open 0m");
  assert.equal(r.table, added.table);
});

test("AC-1781-3: WHEN a stopgap's end check times out THEN the row stays open and check prints its age", () => {
  const added = committed("slow", "node checks/wait.mjs");
  const r = stopgap(["check"], { dir: added.dir, timeoutMs: 300 });
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out.trim(), "stopgap slow open 0m");
  assert.equal(r.table, added.table);
});

test("AC-1781-3: the age counts from the row's added time, and only the passing row retires", () => {
  const dir = repo();
  add(dir, "stays", "node checks/exit.mjs 1");
  add(dir, "ends", "node checks/exit.mjs 0");
  commit(dir);
  const later = spawnSync(process.execPath, [SCRIPT, "check", "--root", dir], { encoding: "utf8", env: safeEnv({ ONRAILS_NOW: "2026-12-14T15:00:00Z" }) });
  assert.equal(later.stdout.trim(), "stopgap stays open 2d\nstopgap ends retired: check passed");
});

test("AC-1781-2: retire by hand closes a row, and an unknown id exits 2", () => {
  const added = committed("park-guards", "node checks/exit.mjs 1");
  assert.equal(stopgap(["retire", "--id", "nope"], { dir: added.dir }).status, 2);
  const r = stopgap(["retire", "--id", "park-guards"], { dir: added.dir });
  assert.equal(r.status, 0, r.err);
  assert.match(r.table, /retired 2026-12-12T12:00:00.000Z by hand/);
  commit(added.dir);
  const after = stopgap(["check"], { dir: added.dir });
  assert.equal(after.status, 0, after.err);
  assert.equal(after.out.trim(), "");
});

test("the reserved id `id` is refused by add: exit 2, nothing written", () => {
  const r = stopgap(["add", "--id", "id", "--why", "w", "--until", "false"]);
  assert.equal(r.status, 2);
  assert.match(r.err, /reserved/);
  assert.equal(r.table, null);
});

test("only the exact header row is skipped: a row whose id is `id` is listed and kept by the next add", () => {
  const dir = repo();
  handTable(dir, ["| id | w | c | 2026-12-12T12:00:00Z | node checks/exit.mjs 1 | open |"]);
  assert.equal(stopgap(["list"], { dir }).out.trim(), "stopgap id open 0m · w · ends when `node checks/exit.mjs 1` exits 0");
  const next = add(dir, "other", "node checks/exit.mjs 1");
  assert.equal(next.status, 0, next.err);
  assert.match(next.table, /\| id \| w \| c \|/);
  assert.match(next.table, /\| other \|/);
});

test("AC-1781-4: coordinate/SKILL.md's sweep names stopgap.mjs check and says a gate without a row is ignored", () => {
  const text = coordinateText();
  const sweep = text.split("\n").filter((line) => line.includes("**stopgaps:**"));
  assert.equal(sweep.length, 1, "one stopgaps bullet in the sweep step");
  assert.match(sweep[0], /stopgap\.mjs check/);
  assert.match(sweep[0], /a gate with no row is ignored/i);
  assert.match(text, /only with `node [^`]*stopgap\.mjs add/);
});
