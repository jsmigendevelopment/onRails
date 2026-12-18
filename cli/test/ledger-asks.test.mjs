// #2110. Every command runs in a fresh process with only the project's board folder in common.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { coordinateText } from "./coordinate-text.mjs";

const LEDGER = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/ledger.mjs", import.meta.url));
const now = "2026-12-15T10:00:00.000Z";
const deadline = "2026-12-15T14:00:00.000Z";
const ask = (n) => ({
  job: `Build #${n}`, where: "visible", owner: `lane-${n}`, restrictions: [`only module ${n}`],
  proof: `pr:feat/${n}-work`, check_by: deadline,
});

function project() {
  const cwd = tmp("onrails-asks-"), home = tmp("onrails-asks-home-");
  const env = safeEnv({ HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: "", ONRAILS_NOW: now });
  execFileSync("git", ["init", "-q"], { cwd, env });
  execFileSync("git", ["remote", "add", "origin", "https://github.com/acme/app"], { cwd, env });
  const run = (args, input, flags = []) => spawnSync(process.execPath, [...flags, LEDGER, "--project", "app", ...args], {
    cwd, encoding: "utf8", env, input: JSON.stringify(input),
  });
  const rows = (flags) => {
    const r = run(["list", "--json"], undefined, flags);
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  return { cwd, run, rows, env, file: join(home, ".onrails", "boards", "app.ledger.jsonl") };
}

test("AC-2110-1: one source event registers three independently provable owner asks", () => {
  const p = project();
  const message = { source: "chat/42", asks: [ask(1), ask(2), ask(3)] };
  const registered = p.run(["register"], message);
  assert.equal(registered.status, 0, registered.stderr);
  const ids = JSON.parse(registered.stdout);
  assert.equal(new Set(ids).size, 3);
  assert.deepEqual(p.rows().map(({ id, source, job }) => [id, source, job]), [
    [ids[0], "chat/42", "Build #1"], [ids[1], "chat/42", "Build #2"], [ids[2], "chat/42", "Build #3"],
  ]);
  for (const n of [2, 3, 1]) {
    const proof = { number: 40, headRefName: `feat/${n}-work`, author: { login: "acme" },
      createdAt: "2026-12-15T11:00:00Z", isCrossRepository: false };
    writeFileSync(join(p.cwd, "prs.json"), JSON.stringify([proof]));
    const closed = p.run(["close", ids[n - 1], "--github", "prs.json"]);
    assert.equal(closed.status, 0, closed.stderr);
    ids[n - 1] = null;
    assert.deepEqual(p.rows().map((r) => r.id), ids.filter(Boolean));
  }
  assert.equal(p.run(["register"], message).status, 2, "a replay cannot reopen completed asks");
  assert.deepEqual(p.rows(), []);
});

test("AC-2110-2: no acknowledgement, claim or dispatch on storage failure, no unrecorded launch", () => {
  const p = project();
  const message = { source: "chat/43", asks: [ask(1)] };
  const id = JSON.parse(p.run(["register"], message).stdout)[0];
  assert.equal(p.run(["dispatch", "ask-000000001-00000@r1", "1"]).status, 2, "unknown ID");
  const add = ["add", "job=claim #8", "kind=builder", "where=visible", "proof=pr:feat/8-work", `check_by=${deadline}`];
  // Even as root, no file can be written where a directory stands.
  renameSync(p.file, p.file + ".saved");
  mkdirSync(p.file);
  for (const args of [["register"], add, ["dispatch", id, "1"]]) {
    const result = p.run(args, { ...message, source: "chat/44" });
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /^ledger: .+/);
  }
  rmdirSync(p.file);
  renameSync(p.file + ".saved", p.file);
  assert.deepEqual(p.rows()[0].attempt, { generation: 1, status: "pending" });
  assert.equal(p.run(["dispatch", id, "1"]).status, 0);
  assert.equal(p.run(["dispatch", id, "1"]).status, 2, "no second dispatch");
  const claim = p.run(add);
  assert.equal(claim.status, 0, claim.stderr);
  assert.deepEqual(p.rows()[1].attempt, { generation: 1, status: "pending" });
});

test("AC-2110-2: killing the writer just before acknowledgement leaves the obligation and pending attempt", () => {
  const p = project();
  const message = { source: "chat/45", asks: [ask(2)] };
  writeFileSync(join(p.cwd, "crash.mjs"), 'process.stdout.write = () => process.kill(process.pid, "SIGKILL");');
  const killed = p.run(["register"], message, ["--import", "./crash.mjs"]);
  assert.equal(killed.signal, "SIGKILL", killed.stderr);
  assert.equal(killed.stdout, "");
  const [row] = p.rows();
  assert.equal(row.source, "chat/45");
  assert.equal(row.job, "Build #2");
  assert.deepEqual(row.attempt, { generation: 1, status: "pending" });
  assert.equal(p.run(["register"], message).status, 2);
  const retry = p.run(["retry", row.id, "1", "--words", "Try again"]);
  assert.equal(retry.status, 2, "a pending attempt has not been dispatched yet");
  assert.match(retry.stderr, /pending/);
  assert.equal(p.run(["dispatch", row.id, "1"]).status, 0);
});

test("AC-2110-3: five asks survive three context compactions and a restart, retries keep their deadline", () => {
  const p = project();
  const ids = [];
  for (let n = 1; n <= 5; n++) {
    const row = { ...ask(n), alive_by: `2026-12-15T10:0${n}:00Z` };
    const result = p.run(["register"], { source: `event-${n}`, asks: [row] });
    assert.equal(result.status, 0, result.stderr);
    ids.push(JSON.parse(result.stdout)[0]);
  }
  const expected = ids.map((id, i) => ({
    id, source: `event-${i + 1}`, owner: `lane-${i + 1}`, restrictions: [`only module ${i + 1}`],
    proof: `pr:feat/${i + 1}-work`, alive_by: `2026-12-15T10:0${i + 1}:00.000Z`, check_by: deadline,
  }));
  const recover = (flags) => p.rows(flags).map(({ id, source, owner, restrictions, proof, alive_by, check_by }) =>
    ({ id, source, owner, restrictions, proof, alive_by, check_by }));
  mkdirSync(join(p.cwd, "docs"));
  // The new process reads only the count-only note before running the ledger. The parent keeps expected terms for assertions.
  writeFileSync(join(p.cwd, "resume.mjs"), `
    import assert from "node:assert/strict";
    import { readFileSync } from "node:fs";
    assert.match(readFileSync("docs/state.md", "utf8"), /^Pass [1-3]: five open requests[.]\\n$/);
  `);
  const fromNote = ["--import", "./resume.mjs"];
  assert.deepEqual(recover(), expected);
  for (let pass = 1; pass <= 3; pass++) {
    writeFileSync(join(p.cwd, "docs/state.md"), `Pass ${pass}: five open requests.\n`);
    assert.deepEqual(recover(fromNote), expected, `after compaction ${pass}`);
  }
  assert.deepEqual(recover(fromNote), expected, "after restart");
  const id = ids[2];
  assert.equal(p.run(["dispatch", id, "1"]).status, 0);
  assert.equal(p.run(["retry", id, "1"]).status, 2, "no authorisation");
  assert.equal(p.run(["retry", id, "1", "--words", " "]).status, 2, "empty authorisation");
  p.env.ONRAILS_NOW = "2026-12-15T12:00:00.000Z";
  const retry = ["retry", id, "1", "--words", "Try #3 again"];
  const result = p.run(retry);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(p.run(retry).status, 2, "stale authorisation");
  assert.equal(p.run(["dispatch", id, "1"]).status, 2);
  assert.deepEqual(p.rows()[2].attempt, { generation: 2, status: "pending" });
  assert.equal(p.run(["dispatch", id, "2"]).status, 0);
  assert.deepEqual(recover(), expected);
});

test("AC-2110-2: an incomplete write refuses dispatch without corrupting the last readable registration", () => {
  const p = project();
  const result = p.run(["register"], { source: "chat/46", asks: [ask(3)] });
  const id = JSON.parse(result.stdout)[0];
  const partial = readFileSync(p.file, "utf8").trimEnd();
  writeFileSync(p.file, partial);
  const denied = p.run(["dispatch", id, "1"]);
  assert.equal(denied.status, 2);
  assert.match(denied.stderr, /unterminated/);
  assert.equal(denied.stdout, "");
  assert.equal(readFileSync(p.file, "utf8"), partial);
  assert.equal(p.rows()[0].attempt.status, "pending");
});

test("AC-2110-2: skills gate acknowledgement, claims and launches and recover pending work after a restart", () => {
  const skill = (name) => readFileSync(new URL(`../../.agents/skills/${name}/SKILL.md`, import.meta.url), "utf8");
  const ask = skill("ask"), coordinate = coordinateText();
  assert.match(ask, /Before acknowledging an owner message.*ledger\.mjs register --project/);
  assert.match(ask, /Only exit 0 with one ID per ask allows acknowledgement/);
  assert.match(coordinate, /before posting the claim, persist the pending builder attempt/);
  assert.match(coordinate, /Before every launch.*ledger\.mjs dispatch <id> <generation>.*Only exit 0 allows the tool call/);
  assert.match(coordinate, /After compaction or restart.*ledger\.mjs list --project <project> --json.*dispatch the existing pending generation/);
});
