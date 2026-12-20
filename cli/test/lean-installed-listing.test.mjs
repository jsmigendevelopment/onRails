// Tests for scripts/lean/installed-listing.mjs (#3060 slice 2): project-only skills in the startup listing, an
// installed project against a supplied clean project. Synthetic skills only, built here in temp folders.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { skillListing } from "../../scripts/lean/context-size.mjs";
import { compareAll, compareListings, parseArgs } from "../../scripts/lean/installed-listing.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/installed-listing.mjs", import.meta.url));
const DIRS = [".claude/skills", ".agents/skills"];

/** A project root with the same skills (name -> description) in each listed skills folder. */
function project(skills, dirs = DIRS) {
  const root = tmp("onrails-lean-listing-");
  for (const dir of dirs) {
    for (const [name, desc] of Object.entries(skills)) {
      put(root, `${dir}/${name}/SKILL.md`, `---\nname: ${name}\ndescription: ${desc}\n---\n\nSynthetic body.\n`);
    }
  }
  return root;
}

// Listing lines: "- alpha: Use when alpha.\n" 25 B, "- beta: Use when beta.\n" 23 B,
// "- beta: Use when beta runs long.\n" 33 B (+10 B), "- gamma: Use when gamma.\n" 25 B.
const CLEAN = { alpha: "Use when alpha.", beta: "Use when beta." };
const INSTALLED = { alpha: "Use when alpha.", beta: "Use when beta runs long.", gamma: "Use when gamma." };

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

test("AC-1913102-1: WHEN the installed project adds a skill and changes a second description THEN added, removed and changed bytes reconcile with the signed total", () => {
  const installed = project(INSTALLED);
  const clean = project(CLEAN);
  const result = compareAll(installed, clean);
  assert.deepEqual({ targets: result.targets, measured: result.measured, unavailable: result.unavailable, reconciled: result.reconciled },
    { targets: 2, measured: 2, unavailable: 0, reconciled: true });
  for (const [i, target] of ["claude-code", "codex"].entries()) {
    assert.deepEqual(result.rows[i], {
      target,
      status: "measured",
      installedBytes: 83,
      cleanBytes: 48,
      added: { count: 1, bytes: 25 },
      removed: { count: 0, bytes: 0 },
      changed: { count: 1, bytes: 10 },
      total: 35,
      reconciled: true,
    });
  }
  // The same numbers skillListing reports per target, so the split is context-size.mjs's own measure.
  for (const dir of DIRS) {
    assert.equal(skillListing(join(installed, dir)).bytes - skillListing(join(clean, dir)).bytes, 35);
  }

  const out = run("--installed", installed, "--clean", clean);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^claude-code: 83 B installed, 48 B clean, \+35 B total$/m);
  assert.match(out.stdout, /^ {2}added: 1 skills, \+25 B$/m);
  assert.match(out.stdout, /^ {2}removed: 0 skills, -0 B$/m);
  assert.match(out.stdout, /^ {2}changed: 1 skills, \+10 B$/m);
  assert.match(out.stdout, /^measured: 2 of 2 targets/m);
  // Counts only: no skill name, description or path in the report.
  for (const secret of ["alpha", "beta", "gamma", "Use when", installed, clean]) assert.equal(out.stdout.includes(secret), false, secret);
  const json = run("--json", "--installed", installed, "--clean", clean);
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), result);
});

test("AC-1913102-1: a removed skill and a shrunk description count as negative bytes and still reconcile", () => {
  const split = compareListings(
    { bytes: 30, skills: [{ skill: "a", bytes: 30 }] },
    { bytes: 60, skills: [{ skill: "a", bytes: 35 }, { skill: "b", bytes: 25 }] },
  );
  assert.deepEqual(split, {
    installedBytes: 30,
    cleanBytes: 60,
    added: { count: 0, bytes: 0 },
    removed: { count: 1, bytes: 25 },
    changed: { count: 1, bytes: -5 },
    total: -30,
    reconciled: true,
  });
});

test("AC-1913102-2: WHEN the clean project lacks a target's skills folder THEN that target is unavailable and out of the measured denominator", () => {
  const installed = project(INSTALLED);
  const clean = project(CLEAN, [".claude/skills"]);
  const result = compareAll(installed, clean);
  assert.deepEqual({ measured: result.measured, unavailable: result.unavailable }, { measured: 1, unavailable: 1 });
  assert.equal(result.rows[0].status, "measured");
  assert.equal(result.rows[0].total, 35);
  assert.deepEqual(result.rows[1], { target: "codex", status: "unavailable", reason: ".agents/skills absent in the clean project" });

  const out = run("--installed", installed, "--clean", clean);
  assert.equal(out.status, 1, out.stderr);
  assert.match(out.stdout, /^codex: unavailable \(\.agents\/skills absent in the clean project\)$/m);
  assert.match(out.stdout, /^measured: 1 of 2 targets/m);
  assert.equal(/codex: .* B total/.test(out.stdout), false);
});

test("AC-1913102-2: WHEN a root is missing THEN every target is unavailable, nothing measured, exit 1", () => {
  const clean = project(CLEAN);
  const absent = join(tmp("onrails-lean-listing-"), "no-such-project");
  const result = compareAll(absent, clean);
  assert.deepEqual({ measured: result.measured, unavailable: result.unavailable }, { measured: 0, unavailable: 2 });
  assert.ok(result.rows.every((t) => t.status === "unavailable" && t.reason.endsWith("absent in the installed project")));
  const out = run("--installed", absent, "--clean", clean);
  assert.equal(out.status, 1, out.stderr);
  assert.match(out.stdout, /^measured: 0 of 2 targets/m);
});

test("bad arguments exit 2 with the usage line", () => {
  assert.equal(parseArgs(["--installed", "a"]), null);
  assert.equal(parseArgs(["--installed", "a", "--clean"]), null);
  assert.equal(parseArgs(["--installed", "a", "--clean", "b", "--extra"]), null);
  assert.deepEqual(parseArgs(["--json", "--clean", "b", "--installed", "a"]), { json: true, installed: "a", clean: "b" });
  const out = run("--installed", "only-one");
  assert.equal(out.status, 2);
  assert.match(out.stderr, /^usage: installed-listing\.mjs/);
});
