// #2934 slice 2 (#2861): scripts/lean/refresh-bundle.mjs reproduces and refreshes the combined plugin bundle in a
// disposable checkout. The fixture is a shared clone of this checkout's HEAD, made bundle-clean as its base, then the
// two reference edits #2858 and #2857 made (tanstack/README.md and change-it-safely.md, source and mirror each) replayed
// as marker lines, in both orders. Nothing here pushes or reaches GitHub.
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = fileURLToPath(new URL("../../scripts/lean/refresh-bundle.mjs", import.meta.url));
const GIT = "/usr/bin/git";
const OPTIONS = { timeout: 120_000 };
const REF = "stack-tanstack-start/references";
// #2858 changed the tanstack README, #2857 change-it-safely.md. Each in the source tree and its .claude mirror.
const CHANGE_2858 = { file: `${REF}/tanstack/README.md`, marker: "Replayed #2858 reference edit." };
const CHANGE_2857 = { file: `${REF}/change-it-safely.md`, marker: "Replayed #2857 reference edit." };
const COPIES = [CHANGE_2857, CHANGE_2858].flatMap(({ file }) => [".agents", ".claude"].map((tree) => `plugin/cli/kit/files/core/${tree}/skills/${file}`));
const EXPECTED = [...COPIES, "plugin/cli/kit/manifest.json"].sort();

const env = () => safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
const GIT_ID = ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false", "-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid"];
function git(dir, ...args) {
  const r = spawnSync(GIT, [...GIT_ID, ...args], { cwd: dir, encoding: "utf8", env: env(), maxBuffer: 64 * 1024 * 1024 });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}
function refresh(repo, ...args) {
  const r = spawnSync(process.execPath, [SCRIPT, "--json", "--repo", repo, ...args], { encoding: "utf8", env: env(), maxBuffer: 16 * 1024 * 1024, timeout: 100_000 });
  return { code: r.status, report: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr };
}
function commit(dir, message) {
  git(dir, "add", "--all");
  git(dir, "commit", "--quiet", "-m", message);
  return git(dir, "rev-parse", "HEAD");
}
function replay(dir, { file, marker }) {
  for (const tree of [".agents", ".claude"]) appendFileSync(join(dir, tree, "skills", file), `\n${marker}\n`);
  return commit(dir, marker);
}
/** The source checkout's HEAD and its full status, to prove a run never writes it. */
const state = (dir) => [git(dir, "rev-parse", "HEAD"), git(dir, "status", "--porcelain=v1", "--untracked-files=all")];

let shared;
/** One bundle-clean base commit, built once: a shared clone of HEAD with the generator's output committed. */
function base() {
  if (shared) return shared;
  const dir = tmp("onrails-refresh-src-");
  git(dir, "clone", "--quiet", "--shared", "--no-checkout", REPO, "src");
  const src = join(dir, "src");
  git(src, "checkout", "--quiet", "-B", "aimain", git(REPO, "rev-parse", "HEAD"));
  const gen = spawnSync(process.execPath, ["cli/scripts/bundle.mjs"], { cwd: src, encoding: "utf8", env: env() });
  assert.equal(gen.status, 0, gen.stderr);
  shared = { src, sha: commit(src, "bundle-clean base") };
  return shared;
}
/** A fresh branch at the base, checked out in the shared source clone. */
function branch(name) {
  const { src, sha } = base();
  git(src, "checkout", "--quiet", "-B", name, sha);
  return src;
}

test("AC-2861-3: #2858 and #2857 replayed in either order give one refresh with the same four copies and manifest, and a second run changes nothing", OPTIONS, () => {
  const trees = [];
  for (const [name, order] of [["order-58-57", [CHANGE_2858, CHANGE_2857]], ["order-57-58", [CHANGE_2857, CHANGE_2858]]]) {
    const src = branch(name);
    for (const change of order) replay(src, change);
    const before = state(src);
    const { code, report } = refresh(src, "--keep", name);
    assert.equal(code, 0);
    assert.equal(report.status, "refresh");
    assert.equal(report.eligible, true);
    assert.equal(report.input.sha, git(src, "rev-parse", name));
    assert.equal(report.input.tree, git(src, "rev-parse", `${name}^{tree}`));
    assert.deepEqual(report.changed.map((c) => c.path), EXPECTED);
    assert.ok(report.changed.every((c) => c.status === "M"));
    assert.deepEqual(report.repeat, []);
    assert.match(report.result.manifest, /^sha256:[0-9a-f]{64}$/);
    assert.deepEqual(state(src), before, "the source checkout stays untouched");
    // Neither change is lost: each copy carries its own marker, whichever landed first.
    for (const { file, marker } of [CHANGE_2858, CHANGE_2857]) {
      for (const tree of [".agents", ".claude"]) assert.match(readFileSync(join(report.checkout, "plugin/cli/kit/files/core", tree, "skills", file), "utf8"), new RegExp(marker.replace(/[.#]/g, "\\$&")));
    }
    // The second run, on the refreshed commit in the kept copy, counts added paths too and finds nothing to do.
    const again = refresh(report.checkout, report.result.sha);
    assert.equal(again.code, 0);
    assert.equal(again.report.status, "current");
    assert.deepEqual(again.report.changed, []);
    assert.equal(again.report.result.manifest, report.result.manifest);
    rmSync(report.checkout, { recursive: true, force: true });
    trees.push({ tree: report.result.tree, manifest: report.result.manifest });
  }
  assert.deepEqual(trees[0], trees[1], "both orders give one tree and one manifest");
});

test("AC-2861-4: broken sync, a moved base or unrelated output is reported with its cause and no eligible refresh", OPTIONS, async (t) => {
  const ineligible = (src, cause, ...args) => {
    const before = state(src);
    const { code, report } = refresh(src, ...args);
    assert.equal(code, 1);
    assert.equal(report.status, "ineligible");
    assert.equal(report.eligible, false);
    assert.equal(report.cause, cause);
    assert.equal(report.result, null);
    assert.deepEqual(state(src), before, "the source checkout stays untouched");
    return report;
  };

  await t.test("clean control: the same replay with nothing mutated is eligible", () => {
    const src = branch("control");
    replay(src, CHANGE_2858);
    const { code, report } = refresh(src, "control");
    assert.equal(code, 0);
    assert.equal(report.eligible, true);
    assert.equal(report.cause, null);
  });

  await t.test("broken sync: a source edited without its mirror", () => {
    const src = branch("sync-broken");
    appendFileSync(join(src, ".agents/skills", CHANGE_2858.file), "\nSource only.\n");
    commit(src, "source without mirror");
    const report = ineligible(src, "sync-failed", "sync-broken");
    assert.match(report.detail, /tanstack\/README\.md/);
    assert.deepEqual(report.changed, [], "nothing is generated after a failed sync");
  });

  await t.test("moved base: the branch gained a commit after the snapshot", () => {
    const src = branch("moved");
    const snapshot = replay(src, CHANGE_2858);
    replay(src, CHANGE_2857);
    const report = ineligible(src, "base-moved", "--expect", snapshot, "moved");
    assert.match(report.detail, new RegExp(snapshot));
  });

  await t.test("unrelated output: the generator also writes outside plugin/cli", () => {
    const src = branch("unrelated");
    replay(src, CHANGE_2858);
    appendFileSync(join(src, "cli/scripts/bundle.mjs"), '\nwriteFile(join(REPO, "docs", "stray-output.md"), "stray\\n");\n');
    commit(src, "stray generator output");
    const report = ineligible(src, "unrelated-output", "unrelated");
    assert.equal(report.detail, "A docs/stray-output.md");
  });

  await t.test("nonrepeatable: a manifest that differs on every run", () => {
    const src = branch("manifest-drift");
    replay(src, CHANGE_2858);
    appendFileSync(join(src, "cli/scripts/bundle.mjs"), '\nwriteFile(join(PLUGIN_CLI, "kit", "manifest.json"), JSON.stringify({ run: String(process.hrtime.bigint()) + Math.random() }) + "\\n");\n');
    commit(src, "nonrepeatable manifest");
    const report = ineligible(src, "not-repeatable", "manifest-drift");
    assert.deepEqual(report.repeat, ["M plugin/cli/kit/manifest.json"]);
  });

  await t.test("nonrepeatable: a new path added on every run", () => {
    const src = branch("added-path");
    replay(src, CHANGE_2858);
    appendFileSync(join(src, "cli/scripts/bundle.mjs"), '\nwriteFile(join(PLUGIN_CLI, `run-${process.hrtime.bigint()}.txt`), "x\\n");\n');
    commit(src, "added path per run");
    const report = ineligible(src, "not-repeatable", "added-path");
    // The generator clears plugin/cli first, so the first run's file shows as deleted and the new one as added.
    const [first] = report.changed.filter((c) => c.path.startsWith("plugin/cli/run-")).map((c) => c.path);
    assert.ok(first, "the first run's added path is part of the refresh");
    assert.equal(report.repeat.length, 2);
    assert.ok(report.repeat.includes(`D ${first}`));
    assert.ok(report.repeat.some((line) => /^A plugin\/cli\/run-\d+\.txt$/.test(line) && line !== `A ${first}`));
  });
});

test("an unknown revision or a stray flag exits 2 with the usage", () => {
  const { src } = base();
  assert.equal(refresh(src, "no-such-branch").code, 2);
  assert.equal(refresh(src, "--bogus", "aimain").code, 2);
  assert.equal(refresh(src).code, 2);
});
