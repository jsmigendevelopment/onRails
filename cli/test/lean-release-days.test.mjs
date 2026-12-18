// Tests for scripts/lean/release-days.mjs (#2665): the two 24-hour days around a release. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { releaseDays, releaseWindows } from "../../scripts/lean/release-days.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/release-days.mjs", import.meta.url));
const RELEASE = "2026-12-10T12:00:00Z";
const OBSERVED = { start: "2026-12-09T00:00:00Z", end: "2026-12-12T00:00:00Z" };
const merged = (number, at) => ({ kind: "merged", number, at });

/** The AC-2665-1 example: merges one minute before a noon release, exactly at noon and 24 hours later. */
const EXAMPLE = {
  release: RELEASE,
  repositories: [{
    name: "private-repo-a",
    observed: OBSERVED,
    records: [merged(1, "2026-12-10T11:59:00Z"), merged(2, "2026-12-10T12:00:00Z"), merged(3, "2026-12-11T12:00:00Z")],
  }],
};

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

function example() {
  const dir = tmp("onrails-lean-release-");
  put(dir, "example.json", JSON.stringify(EXAMPLE));
  return join(dir, "example.json");
}

test("AC-2665-1: around a noon release each day records one merge and the merge 24 hours later is outside", () => {
  const file = example();
  const text = run(file);
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "before: merges 1, merges/hour 0.042, fix rounds 0, fix rounds/merged PR 0",
    "  coverage: complete (1 repositories)",
    "after: merges 1, merges/hour 0.042, fix rounds 0, fix rounds/merged PR 0",
    "  coverage: complete (1 repositories)",
    "difference (after - before): merges 0, merges/hour 0, fix rounds/merged PR 0",
    "total (both days): merges 2",
    "",
  ].join("\n"));
  assert.doesNotMatch(text.stdout, /private-repo-a/);

  const json = run("--json", file);
  assert.equal(json.status, 0, json.stderr);
  const r = JSON.parse(json.stdout);
  assert.deepEqual([r.before.merges, r.after.merges, r.total.merges], [1, 1, 2]);
});

test("the windows are the two adjacent days and the observed spans pass through unchanged", () => {
  const input = releaseWindows(EXAMPLE);
  assert.deepEqual(input.windows, {
    before: { start: "2026-12-09T12:00:00.000Z", end: "2026-12-10T12:00:00.000Z" },
    after: { start: "2026-12-10T12:00:00.000Z", end: "2026-12-11T12:00:00.000Z" },
  });
  assert.equal(input.repositories, EXAMPLE.repositories);
});

test("a repository observed only after the release is reported as missing coverage for the day before", () => {
  const late = { ...EXAMPLE.repositories[0], observed: { start: RELEASE, end: "2026-12-12T00:00:00Z" } };
  const r = releaseDays({ release: RELEASE, repositories: [late] });
  assert.equal(r.before.coverage.missing, 1);
  assert.equal(r.difference.complete, false);
});

test("a bad release, a supplied windows field and bad arguments exit 2 without echoing the input", () => {
  const dir = tmp("onrails-lean-release-bad-");
  put(dir, "local.json", JSON.stringify({ ...EXAMPLE, release: "2026-12-10 12:00 private" }));
  put(dir, "windows.json", JSON.stringify({ ...EXAMPLE, windows: {} }));
  const local = run(join(dir, "local.json"));
  assert.equal(local.status, 2);
  assert.match(local.stderr, /^release-days: release: expected an ISO UTC time ending in Z/);
  assert.doesNotMatch(local.stderr, /private/);
  assert.match(run(join(dir, "windows.json")).stderr, /windows: not accepted/);
  assert.equal(run().status, 2);
});
