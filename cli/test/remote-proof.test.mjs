// Tests for remote-proof.mjs (#2432): a remote job is ok only with proof on the forge.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const { main, route, buildProof, fixProof, readRuns } = await import(
  fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/remote-proof.mjs", import.meta.url))
);

const REPO = "acme/app";
const NOW = Date.parse("2026-12-18T12:00:00Z");
const tmpLog = () => join(mkdtempSync(join(tmpdir(), "remote-proof-")), "runs.jsonl");

/** A fake forge: answers GETs from `reads` and records every call. */
function forge(reads) {
  const calls = [];
  const api = (path, { method = "GET", fields = {} } = {}) => {
    calls.push({ method, path, fields });
    if (method !== "GET") return null;
    if (!(path in reads)) throw new Error(`unexpected read ${path}`);
    return reads[path];
  };
  return { api, calls };
}

const run = (argv, api) => {
  const out = [];
  const code = main(argv, { api, log: (line) => out.push(line), now: () => NOW });
  return { code, out };
};

const pull = (number, ref, sha = "a".repeat(40)) => ({ number, state: "open", head: { ref, sha } });
const PULLS = `repos/${REPO}/pulls?state=open&per_page=100`;

test("AC-1: WHEN a remote build exits 0 but no PR exists from the issue's branch THEN the job is failed and the issue is back in ready", () => {
  const log = tmpLog();
  const { api, calls } = forge({ [PULLS]: [pull(9, "feat/24-other"), pull(8, "feat/7-x")] });
  const { code, out } = run(["build", "--issue", "2", "--repo", REPO, "--app", "app", "--log", log], api);
  assert.equal(code, 1);
  assert.match(out[0], /^failed:/);
  const writes = calls.filter((c) => c.method !== "GET");
  assert.deepEqual(writes.map((c) => `${c.method} ${c.path}`), [
    `DELETE repos/${REPO}/issues/2/labels/agent-working`,
    `DELETE repos/${REPO}/issues/2/labels/status%3Ain-progress`,
    `POST repos/${REPO}/issues/2/labels`,
    `POST repos/${REPO}/issues/2/comments`,
  ]);
  assert.equal(writes[2].fields["labels[]"], "status:ready");
  assert.match(writes[3].fields.body, /no open pull request from `feat\/2-\*`/);
  assert.equal(calls.filter((c) => c.method === "GET").length, 1, "the check is one REST read");
  const [row] = readRuns(log);
  assert.deepEqual({ app: row.app, kind: row.kind, issue: row.issue, proved: row.proved }, { app: "app", kind: "build", issue: 2, proved: false });
});

test("AC-1: WHEN an open PR comes from the issue's feat branch THEN the build is proved and nothing is released", () => {
  const log = tmpLog();
  const { api, calls } = forge({ [PULLS]: [pull(12, "feat/2432-codex")] });
  const { code, out } = run(["build", "--issue", "2432", "--repo", REPO, "--log", log], api);
  assert.equal(code, 0);
  assert.equal(out[0], "proved: #12 from feat/2432-codex");
  assert.equal(calls.length, 1);
  assert.equal(readRuns(log)[0].proved, true);
});

test("AC-1: WHEN only a PR for a longer issue number exists THEN it is no proof (feat/24320- is not feat/2432-)", () => {
  assert.equal(buildProof("2432", [pull(1, "feat/24320-x"), pull(2, "chore/2432-x")]), null);
  assert.equal(buildProof("2432", [pull(3, "fix/2432-bug")]).number, 3);
});

test("AC-1: WHEN a claim label is already gone THEN the release still finishes", () => {
  const { api: base, calls } = forge({ [PULLS]: [] });
  const api = (path, opts) => {
    if (opts?.method === "DELETE" && path.endsWith("agent-working")) {
      calls.push({ method: "DELETE", path });
      throw new Error("gh: Label does not exist (HTTP 404)");
    }
    return base(path, opts);
  };
  const { code } = run(["build", "--issue", "5", "--repo", REPO, "--log", tmpLog()], api);
  assert.equal(code, 1);
  assert.ok(calls.some((c) => c.path.endsWith("/comments")));
});

test("AC-1: WHEN --dry-run finds no proof THEN nothing is written to GitHub or the log", () => {
  const log = tmpLog();
  const { api, calls } = forge({ [PULLS]: [] });
  const { code, out } = run(["build", "--issue", "5", "--repo", REPO, "--log", log, "--dry-run"], api);
  assert.equal(code, 1);
  assert.match(out[0], /dry run/);
  assert.equal(calls.length, 1);
  assert.deepEqual(readRuns(log), []);
});

test("AC-1: WHEN the forge read fails THEN it throws, so nothing is released or logged", () => {
  const log = tmpLog();
  const api = () => {
    throw new Error("HTTP 502");
  };
  assert.throws(() => run(["build", "--issue", "5", "--repo", REPO, "--log", log], api), /502/);
  assert.deepEqual(readRuns(log), []);
});

test("AC-2: WHEN a remote fix exits 0 with an unchanged head THEN it counts as a no-op, not a fix round", () => {
  const start = "b".repeat(40);
  const { api } = forge({ [`repos/${REPO}/pulls/30`]: pull(30, "feat/2-x", start) });
  const { code, out } = run(["fix", "--pr", "30", "--start", start, "--repo", REPO], api);
  assert.equal(code, 1);
  assert.match(out[0], /^no-op: .*not a fix round/);
});

test("AC-2: WHEN a remote fix moved the head THEN it counts as a fix", () => {
  const { api } = forge({ [`repos/${REPO}/pulls/30`]: pull(30, "feat/2-x", "c".repeat(40)) });
  assert.equal(run(["fix", "--pr", "30", "--start", "b".repeat(40), "--repo", REPO], api).code, 0);
  assert.equal(fixProof("abc", { head: {} }), "no-op");
});

const rows = (app, outcomes, minutesAgo = 10) =>
  outcomes.map((proved) => ({ at: new Date(NOW - minutesAgo * 60_000).toISOString(), app, kind: "build", proved }));

test("AC-3: WHEN more than 30% of an app's remote builds fail proof in an hour THEN new builds for it go to local lanes", () => {
  const log = tmpLog();
  writeFileSync(log, rows("app", [false, false, true, true, true, true]).map((r) => JSON.stringify(r)).join("\n") + "\n");
  const { code, out } = run(["route", "--app", "app", "--log", log], forge({}).api);
  assert.equal(code, 0);
  assert.deepEqual(out, ["local"]);
});

test("AC-3: WHEN exactly 30% fail, or fewer than 6 runs, or the failures are older than an hour THEN builds stay cloud", () => {
  const ten = [false, false, false, true, true, true, true, true, true, true];
  assert.equal(route("app", rows("app", ten), NOW), "cloud");
  assert.equal(route("app", rows("app", [false, false, false, false, false]), NOW), "cloud");
  assert.equal(route("app", rows("app", [false, false, false, false, false, false], 61), NOW), "cloud");
  assert.equal(route("app", rows("other", [false, false, false, false, false, false]), NOW), "cloud");
});

test("AC-3: WHEN the log has a torn line THEN route skips it and still counts the rest", () => {
  const log = tmpLog();
  const good = rows("app", [false, false, false, true, true, true]).map((r) => JSON.stringify(r));
  writeFileSync(log, `${good.join("\n")}\n{"at":"2026-\n`);
  assert.equal(readRuns(log).length, 6);
  assert.equal(route("app", readRuns(log), NOW), "local");
});

test("a bad argument is a usage error", () => {
  assert.throws(() => run(["build", "--issue", "x", "--repo", REPO], forge({}).api), /usage/);
  assert.throws(() => run(["fix", "--pr", "1", "--start", "not-a-sha", "--repo", REPO], forge({}).api), /usage/);
});
