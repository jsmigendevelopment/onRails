// #982 round 2, AC-982-3: a workflow an older kit recorded in the manifest and the new kit omits is the repo's own now.
// update and update --all list it and keep it; only the explicit --remove-workflows lets the kit update delete it.
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { init } from "../src/init.mjs";
import { update } from "../src/update.mjs";
import { updateAll } from "../src/update-all.mjs";
import { exists, fakeSystem, logger, makeKit, put, read, tmp } from "./helpers.mjs";

const WORKFLOW = ".github/workflows/site.yml";
const STACK = "# Stack\n\n## Automation level\n\n- **Level:** full\n";
const V1 = { "AGENTS.md": "rules v1\n", [WORKFLOW]: "on: push\n" };
const V2 = { "AGENTS.md": "rules v2\n" };

/** A repo with a kit that shipped a workflow installed, and a newer kit without it. git and gh are never reached. */
function adopted() {
  const dir = tmp();
  put(dir, "docs/stack.md", STACK);
  init(dir, { kitDir: makeKit("0.1.0", V1), log: logger() });
  assert.equal(read(dir, WORKFLOW), "on: push\n", "the old kit installed it");
  const calls = [];
  const run = (cmd, args) => (calls.push([cmd, ...args].join(" ")), { ok: false, out: "", err: "no git here" });
  return { dir, kitDir: makeKit("0.2.0", V2), run, calls };
}
const recorded = (dir) => JSON.parse(read(dir, ".onrails.json")).files;

test("AC-982-3: WHEN update runs without --remove-workflows THEN a recorded workflow the new kit omits stays, is listed, and stays recorded", async () => {
  const { dir, kitDir, run, calls } = adopted();
  const was = recorded(dir)[WORKFLOW];
  for (const pass of [1, 2]) {
    const log = logger();
    assert.equal(await update(dir, { kitDir, log, run, yes: true }), 0, log.text());
    assert.equal(read(dir, WORKFLOW), "on: push\n", `pass ${pass}: the workflow is still there`);
    assert.match(log.text(), /keep workflow \(removed from the kit; --remove-workflows deletes it\) \.github\/workflows\/site\.yml/);
    assert.doesNotMatch(log.text(), /delete \(removed from the kit\)/);
    assert.equal(read(dir, "AGENTS.md"), "rules v2\n", "the rest of the kit still updates");
    assert.equal(recorded(dir)[WORKFLOW], was, "the record stays, so --remove-workflows can still remove it later");
  }
  assert.deepEqual(calls.filter((call) => call.startsWith("gh")), [], "nothing reached GitHub");
});

test("AC-982-3: WHEN update --all runs without --remove-workflows THEN the same workflow stays", async () => {
  const { dir, kitDir, run } = adopted();
  const log = logger();
  const sys = fakeSystem({ commands: [], home: tmp("onrails-home-") });
  assert.equal(await updateAll(dir, { kitDir, sys, log, run, yes: true }), 0, log.text());
  assert.equal(read(dir, WORKFLOW), "on: push\n", log.text());
  assert.match(log.text(), /keep workflow .*\.github\/workflows\/site\.yml/);
});

test("AC-982-3: WHEN update runs with --remove-workflows THEN the recorded workflow is deleted, and a dry run deletes nothing", async () => {
  const { dir, kitDir, run } = adopted();
  const dry = logger();
  assert.equal(await update(dir, { kitDir, log: dry, run, dryRun: true, removeWorkflows: true }), 0, dry.text());
  assert.match(dry.text(), /delete \(removed from the kit\) \.github\/workflows\/site\.yml/);
  assert.ok(exists(dir, WORKFLOW), "a dry run writes nothing");

  const log = logger();
  assert.equal(await update(dir, { kitDir, log, run, yes: true, removeWorkflows: true }), 0, log.text());
  assert.ok(!exists(dir, WORKFLOW), "the explicit flag removes it");
});

test("AC-982-3: WHEN the repo edited a recorded workflow THEN update keeps it as before, flag or not", async () => {
  const { dir, kitDir, run } = adopted();
  put(dir, WORKFLOW, "on: pull_request\n");
  const log = logger();
  assert.equal(await update(dir, { kitDir, log, run, yes: true, removeWorkflows: true }), 0, log.text());
  assert.equal(read(dir, WORKFLOW), "on: pull_request\n");
  assert.match(log.text(), /keep \(removed from the kit, but you changed it\) \.github\/workflows\/site\.yml/);
});

test("AC-982-3: WHEN the manifest spells the workflow's path another way THEN update still keeps it, and --remove-workflows still deletes it", async () => {
  for (const spelling of [".github/./workflows/site.yml", ".github//workflows/site.yml", "docs/../.github/workflows/site.yml"]) {
    for (const removeWorkflows of [false, true]) {
      const { dir, kitDir, run } = adopted();
      const manifest = JSON.parse(read(dir, ".onrails.json"));
      manifest.files[spelling] = manifest.files[WORKFLOW];
      delete manifest.files[WORKFLOW];
      put(dir, ".onrails.json", JSON.stringify(manifest));
      const log = logger();
      assert.equal(await update(dir, { kitDir, log, run, yes: true, removeWorkflows }), 0, log.text());
      assert.equal(exists(dir, WORKFLOW), !removeWorkflows, `${spelling}, removeWorkflows ${removeWorkflows}: ${log.text()}`);
    }
  }
});

test("AC-982-3: WHEN a recorded key reaches .github/workflows/ through a symlinked folder in the project THEN update keeps it, lists it and keeps the record, without the flag", async () => {
  for (const spelling of ["wf/site.yml", "wf/./site.yml"]) {
    const { dir, kitDir, run } = adopted();
    symlinkSync(".github/workflows", join(dir, "wf"), "dir");
    const manifest = JSON.parse(read(dir, ".onrails.json"));
    manifest.files[spelling] = manifest.files[WORKFLOW];
    delete manifest.files[WORKFLOW];
    put(dir, ".onrails.json", JSON.stringify(manifest));
    const log = logger();
    assert.equal(await update(dir, { kitDir, log, run, yes: true }), 0, log.text());
    assert.equal(read(dir, WORKFLOW), "on: push\n", `${spelling}: ${log.text()}`);
    assert.match(log.text(), /keep workflow .*wf\/(\.\/)?site\.yml/);
    assert.ok(recorded(dir)[spelling], "the record stays");
  }
});

test("AC-982-3: WHEN removeWorkflows is anything but true (a string, a number, an object) THEN update and update --all remove nothing", async () => {
  for (const removeWorkflows of ["false", "true", "yes", 1, {}]) {
    const one = adopted();
    const log = logger();
    assert.equal(await update(one.dir, { kitDir: one.kitDir, log, run: one.run, yes: true, removeWorkflows }), 0, log.text());
    assert.equal(read(one.dir, WORKFLOW), "on: push\n", `update, ${JSON.stringify(removeWorkflows)}: ${log.text()}`);
    assert.match(log.text(), /keep workflow .*site\.yml/);

    const all = adopted();
    const sys = fakeSystem({ commands: [], home: tmp("onrails-home-") });
    const allLog = logger();
    assert.equal(await updateAll(all.dir, { kitDir: all.kitDir, sys, log: allLog, run: all.run, yes: true, removeWorkflows }), 0, allLog.text());
    assert.equal(read(all.dir, WORKFLOW), "on: push\n", `update --all, ${JSON.stringify(removeWorkflows)}: ${allLog.text()}`);
  }
});
