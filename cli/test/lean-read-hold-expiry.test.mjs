// #3958 slice 4: stopgap-retirement.md explains, in less reading, how an update ends a temporary hold. A shorter read
// must keep the release marker, the sweep command, both outcomes and the rule against retiring a row by hand, and what
// it says the sweep prints must be what the sweep prints. Offline: a throwaway git repo, one passing and one failing end
// check, the sweep's own `check` with --root. No real row is retired and no `retire` runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { git } from "./pr-rules-fakes.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const SOURCE = ".agents/skills/update/references/stopgap-retirement.md";
const COPY = ".claude/skills/update/references/stopgap-retirement.md";
const read = (p) => readFileSync(join(REPO, p), "utf8");
const SCRIPT = join(REPO, ".agents/skills/coordinate/scripts/stopgap.mjs");
const TABLE = "docs/stopgaps.md";
/** The whole reference at aimain ca1dc10d, before the cut, in both mirrors. */
const BEFORE_BYTES = 1165;
const NOW = "2026-12-21T12:00:00Z";

const text = read(SOURCE);

/** A throwaway repo whose committed table has one row with a passing end check and one with a failing end check. */
function holds() {
  const dir = tmp("onrails-hold-expiry-");
  git(dir, "init", "-q");
  mkdirSync(join(dir, "checks"));
  writeFileSync(join(dir, "checks/exit.mjs"), "process.exitCode = Number(process.argv[2] ?? 0);\n");
  git(dir, "add", "checks");
  git(dir, "commit", "-qm", "checks");
  const sweep = (args) => spawnSync(process.execPath, [SCRIPT, ...args, "--root", dir], { encoding: "utf8", env: safeEnv({ ONRAILS_NOW: NOW }) });
  for (const [id, code] of [["park-graphql", 0], ["park-deploys", 1]]) {
    const r = sweep(["add", "--id", id, "--why", "a temporary hold", "--until", `node checks/exit.mjs ${code}`]);
    assert.equal(r.status, 0, r.stderr);
  }
  git(dir, "add", TABLE);
  git(dir, "commit", "-qm", "stopgaps");
  return { dir, sweep };
}

test("AC-3958-4a: WHEN an update's changelog ends a stopgap THEN the reference keeps the marker, sweep command, outcomes and no-hand-retire rule in fewer bytes, in both copies", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  const bytes = Buffer.byteLength(text, "utf8");
  assert.ok(bytes < BEFORE_BYTES, `${SOURCE} is ${bytes} B, under ${BEFORE_BYTES} B before #3958`);

  assert.ok(text.startsWith("# When a release ends a stopgap\n"), "the heading stays");
  for (const label of ["The release example.", "The end check.", "The first sweep retires it.", "What you tell the person."]) {
    assert.ok(text.includes(`**${label}**`), `the ${label} section stays`);
  }
  // Release marker, end check form, sweep command and both outcomes.
  assert.match(text, /`Ends stopgap: <id>`, with the row's id from `docs\/stopgaps\.md`/);
  assert.match(text, /`node <repo script> <args>`, such as `node scripts\/checks\/pr-merged\.mjs 1597`/);
  assert.match(text, /run with no shell\. It exits 0 once the gate is no longer needed\./);
  assert.match(text, /`node \.agents\/skills\/coordinate\/scripts\/stopgap\.mjs check` \(`coordinate`, step 10\)/);
  assert.match(text, /`stopgap <id> retired: check passed`\. The sweep lifts the hold, says so in its status post and lands the changed `docs\/stopgaps\.md` as a docs-only pull request\./);
  assert.match(text, /`stopgap <id> open <age>` and stays/);
  // The prohibition on manual retirement, whole.
  assert.match(text, /Never retire one by hand: no `stopgap\.mjs retire` and no edit to `docs\/stopgaps\.md` from the update\./);
  // The entry already gates the load; the reference no longer repeats its trigger.
  assert.doesNotMatch(text, /Read this only when/);
});

test("AC-3958-4b: WHEN the first sweep runs one passing and one failing end check THEN it prints the two outcomes the reference names, and only the passing row retires", () => {
  const { dir, sweep } = holds();
  const r = sweep(["check"]);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split("\n");

  // The reference's two outcome lines, with <id> and <age> filled in.
  const passed = text.match(/`(stopgap <id> retired: check passed)`/)[1].replace("<id>", "park-graphql");
  const failed = text.match(/`(stopgap <id> open <age>)`/)[1].replace("<id>", "park-deploys").replace("<age>", "0m");
  assert.deepEqual(lines, [passed, failed]);

  // The passing row is retired in the table the sweep lands; the failing one stays open.
  const table = readFileSync(join(dir, TABLE), "utf8");
  assert.match(table, /\| park-graphql \|[^\n]*\| retired 2026-12-21T12:00:00\.000Z check passed \|/);
  assert.match(table, /\| park-deploys \|[^\n]*\| open \|/);
  assert.doesNotMatch(table, /by hand/, "no row was retired by hand");
});
