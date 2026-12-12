// #1781: a temporary gate is a row with an end check; the sweep's `stopgap.mjs check` retires it once the check passes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPT = join(REPO, ".agents/skills/coordinate/scripts/stopgap.mjs");
const NOW = "2026-12-12T12:00:00Z";
const TABLE = "docs/stopgaps.md";

/** Run the script in a fresh project folder (or the given one). */
function stopgap(args, { dir = tmp("onrails-stopgap-"), timeoutMs } = {}) {
  const env = safeEnv({ ONRAILS_NOW: NOW });
  const r = spawnSync(process.execPath, [SCRIPT, ...args, "--root", dir, ...(timeoutMs ? ["--limit-ms", String(timeoutMs)] : [])], { encoding: "utf8", env });
  return { dir, status: r.status, out: r.stdout, err: r.stderr, table: existsSync(join(dir, TABLE)) ? readFileSync(join(dir, TABLE), "utf8") : null };
}
const add = (dir, id, until) => stopgap(["add", "--id", id, "--why", "guards need GraphQL", "--until", until], { dir });

test("AC-1781-1: WHEN add is run with no --until THEN it exits 2 and writes nothing", () => {
  const r = stopgap(["add", "--id", "park-guards", "--why", "guards need GraphQL"]);
  assert.equal(r.status, 2, r.err);
  assert.match(r.err, /--until is required/);
  assert.equal(r.table, null);
  const empty = stopgap(["add", "--id", "park-guards", "--why", "w", "--until", "  "]);
  assert.equal(empty.status, 2);
  assert.equal(empty.table, null);
});

test("AC-1781-1: a row with a pipe in its command round-trips, and a duplicate id is refused", () => {
  const first = add(tmp("onrails-stopgap-"), "park-guards", "test -f a || test -f b");
  assert.equal(first.status, 0, first.err);
  assert.match(first.table, /test -f a \\\|\\\| test -f b/);
  const listed = stopgap(["list"], { dir: first.dir });
  assert.match(listed.out, /stopgap park-guards open 0m .*ends when `test -f a \|\| test -f b` exits 0/);
  const again = add(first.dir, "park-guards", "true");
  assert.equal(again.status, 2);
  assert.equal(again.table, first.table);
});

test("AC-1781-2: WHEN a stopgap's end check exits 0 THEN check marks the row retired and prints retired: check passed", () => {
  const added = add(tmp("onrails-stopgap-"), "park-guards", "true");
  const r = stopgap(["check"], { dir: added.dir });
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out.trim(), "stopgap park-guards retired: check passed");
  assert.match(r.table, /\| retired 2026-12-12T12:00:00.000Z check passed \|/);
  const again = stopgap(["check"], { dir: added.dir });
  assert.equal(again.out.trim(), "", "a retired row is not run again");
});

test("AC-1781-3: WHEN a stopgap's end check exits non-zero THEN the row stays open and check prints its age", () => {
  const added = add(tmp("onrails-stopgap-"), "park-guards", "exit 3");
  const r = stopgap(["check"], { dir: added.dir });
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out.trim(), "stopgap park-guards open 0m");
  assert.equal(r.table, added.table);
});

test("AC-1781-3: WHEN a stopgap's end check times out THEN the row stays open and check prints its age", () => {
  const added = add(tmp("onrails-stopgap-"), "slow", "sleep 5");
  const r = stopgap(["check"], { dir: added.dir, timeoutMs: 300 });
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out.trim(), "stopgap slow open 0m");
  assert.equal(r.table, added.table);
});

test("AC-1781-3: the age counts from the row's added time, and only the passing row retires", () => {
  const dir = tmp("onrails-stopgap-");
  add(dir, "stays", "false");
  add(dir, "ends", "true");
  const later = spawnSync(process.execPath, [SCRIPT, "check", "--root", dir], { encoding: "utf8", env: safeEnv({ ONRAILS_NOW: "2026-12-14T15:00:00Z" }) });
  assert.equal(later.stdout.trim(), "stopgap stays open 2d\nstopgap ends retired: check passed");
});

test("AC-1781-2: retire by hand closes a row, and an unknown id exits 2", () => {
  const added = add(tmp("onrails-stopgap-"), "park-guards", "false");
  assert.equal(stopgap(["retire", "--id", "nope"], { dir: added.dir }).status, 2);
  const r = stopgap(["retire", "--id", "park-guards"], { dir: added.dir });
  assert.equal(r.status, 0, r.err);
  assert.match(r.table, /retired 2026-12-12T12:00:00.000Z by hand/);
  assert.equal(stopgap(["check"], { dir: added.dir }).out.trim(), "");
});

test("AC-1781-4: coordinate/SKILL.md's sweep names stopgap.mjs check and says a gate without a row is ignored", () => {
  const text = readFileSync(join(REPO, ".agents/skills/coordinate/SKILL.md"), "utf8");
  assert.match(text, /\*\*stopgaps:\*\*[^\n]*stopgap\.mjs check/);
  assert.match(text, /A gate with no row is not a gate[^\n]*ignored/);
  assert.match(text, /only with `node [^`]*stopgap\.mjs add/);
});
