// #2053: evidence.mjs verify on a claim that matches over 100 records across main's history, at a catch-up merge head.
// Main's code (d9c5d35) spent a git process per path per record there, and ran for over an hour on this repository.
// The history is built with one `git fast-import`, so the fixture costs seconds. A `git` shim first on PATH counts the
// git processes verify starts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fake, nodeOnly, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { findCommand } from "../src/system.mjs";
import { git } from "./pr-rules-fakes.mjs";
import { dayFolder, fileName } from "../../.agents/skills/coordinate/scripts/insights-record.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/evidence.mjs", import.meta.url));
const BIN = nodeOnly();
const MAIN_RECORDS = 121;
const FORK = 60;
const CLAIM = "node -e 0";

const put = (dir, path, text) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const commit = (dir, msg) => {
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", msg);
  return git(dir, "rev-parse", "HEAD").trim();
};
const data = (text) => `data ${Buffer.byteLength(text)}\n${text}\n`;
const evidence = (issue, sha, exit = 0) => `${JSON.stringify({ v: 1, issue, command: CLAIM, exit_code: exit, seconds: 1, sha, artifacts: {}, at: "2026-12-01T00:00:00.000Z", tool: "evidence.mjs 1" })}\n`;

/** One valid insights record a day's builder added on main, as the writer lays it out. */
function insights(i) {
  const record = { v: 1, kind: "job", at: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(), issue: 3000 + i, pr: null, sha: null, job: "build", tool: "claude-code", model: "unknown", effort: "unknown", outcome: "started" };
  return [`${dayFolder(record)}/${fileName(record, i.toString(16).padStart(6, "0"))}`, `${JSON.stringify(record, null, 2)}\n`];
}

/** Main: MAIN_RECORDS commits, each changing src/m.js and adding an insights record. feat: forked at commit FORK, adds
 * src/f.js. All in one fast-import stream. */
function importHistory(dir) {
  let stream = "";
  for (let i = 0; i < MAIN_RECORDS; i++) {
    stream += `commit refs/heads/main\nmark :${i + 1}\ncommitter t <t@example.com> ${1796083200 + i * 60} +0000\n${data(`m${i}`)}`;
    stream += `M 100644 inline src/m.js\n${data(`${i}\n`)}`;
    if (i === 0) stream += `M 100644 inline src/a.js\n${data("a\n")}`;
    else stream += `M 100644 inline ${insights(i)[0]}\n${data(insights(i)[1])}`;
  }
  stream += `commit refs/heads/feat\ncommitter t <t@example.com> ${1796083200 + FORK * 60 + 30} +0000\n${data("feature")}from :${FORK + 1}\n`;
  stream += `M 100644 inline src/f.js\n${data("feature\n")}`;
  const r = spawnSync("git", ["fast-import", "--quiet"], { cwd: dir, input: stream, encoding: "utf8", env: safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }) });
  assert.equal(r.status, 0, r.stderr);
}

/** The repo: a record for CLAIM at every main commit, committed on main, and feat's own passing record. `after(dir)`
 * runs on feat after its record. Then main is merged into feat, a catch-up merge, and the verifier's checkout is main. */
function catchUp(after = () => {}) {
  const dir = tmp("onrails-evidence-speed-");
  git(dir, "init", "-q", "-b", "main");
  importHistory(dir);
  git(dir, "reset", "-q", "--hard", "main");
  const mains = git(dir, "rev-list", "--reverse", "main").trim().split("\n");
  mains.forEach((sha, i) => put(dir, `docs/evidence/${1000 + i}/${sha}.jsonl`, evidence(1000 + i, sha)));
  commit(dir, "main's records");
  git(dir, "switch", "-q", "feat");
  const feat = git(dir, "rev-parse", "HEAD").trim();
  put(dir, `docs/evidence/2053/${feat}.jsonl`, evidence(2053, feat));
  commit(dir, "feat's record");
  after(dir);
  git(dir, "merge", "-q", "--no-ff", "-m", "merge main", "main");
  const head = git(dir, "rev-parse", "HEAD").trim();
  git(dir, "switch", "-q", "main");
  return { dir, head, mains };
}

/** verify `head` with a `git` shim first on PATH that logs each git process it starts. */
function verify(dir, head) {
  const shim = tmp("onrails-git-shim-");
  const log = join(shim, "calls.log");
  writeFileSync(log, "");
  fake(shim, "git", `#!/bin/sh\necho x >> '${log}'\nexec '${findCommand("git")}' "$@"\n`);
  const body = join(shim, "body.md");
  writeFileSync(body, `## Summary\n\nChecks:\n- ${CLAIM}\n`);
  const env = safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }, { bins: [shim, BIN] });
  const started = process.hrtime.bigint();
  const r = spawnSync(process.execPath, [SCRIPT, "verify", "9", "--repo", "acme/app", "--sha", head, "--body-file", body], { cwd: dir, encoding: "utf8", env, timeout: 120000 });
  const seconds = Number(process.hrtime.bigint() - started) / 1e9;
  return { ...r, seconds, calls: readFileSync(log, "utf8").split("\n").filter(Boolean).length };
}

test("AC-2053-1: WHEN a claim matches more than 100 records across main's history and the head is a catch-up merge THEN verify finishes in under 60 seconds, at most one git process per record that can't back the claim, and passes as before", unixOnly, () => {
  const { dir, head } = catchUp();
  const r = verify(dir, head);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout.trim(), `Evidence: verified 1 claim(s) @ ${head}`);
  assert.ok(r.seconds < 60, `verify took ${r.seconds} s`);
  // 122 records, 121 of them at main commits that can't back the claim: one git process each at most, all told.
  assert.ok(r.calls <= MAIN_RECORDS, `verify started ${r.calls} git processes for ${MAIN_RECORDS + 1} records`);
});

test("AC-2053-1: WHEN no record backs the claim THEN verify fails in under 60 seconds with main's failure line, from the first record", unixOnly, () => {
  const { dir, head, mains } = catchUp((d) => {
    put(d, "src/f.js", "changed after the record\n");
    commit(d, "code after the record");
  });
  const r = verify(dir, head);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  // Every record has one problem, so main reports the first in file order: issue 1000, at main's first commit.
  const first = mains[0];
  assert.equal(r.stdout, `Evidence: fail @ ${head}\n  - claim "${CLAIM}": changed after its record at ${first.slice(0, 12)} (docs/evidence/1000/${first}.jsonl:1): src/f.js, src/m.js\n`);
  assert.ok(r.seconds < 60, `verify took ${r.seconds} s`);
});
