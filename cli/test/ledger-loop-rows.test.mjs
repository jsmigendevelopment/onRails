// #1662: a launched loop's ledger row keeps asking for fresh proof. every= stands on an agent, session or remote row,
// or= gives it a second proof, a receipt is never standing proof, and end closes a loop that stopped on purpose.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const LEDGER = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/ledger.mjs", import.meta.url));
const LAUNCH = "2026-11-27T10:00:00Z";
const at = (hhmm) => `2026-11-27T${hhmm}:00Z`;
const REF = "handoff-000000010-00000@r1";
const LOOPS = ["agent", "session", "remote"];
const ONCE = /a receipt proves a start, once, so it goes in alive=/;

const comment = (hhmm, body) => ({ author: { login: "me" }, createdAt: at(hhmm), body, editor: null, lastEditedAt: null });
const issue = (comments) => ({ number: 5, title: "Issue 5", body: "", author: { login: "acme" }, createdAt: at("08:00"), comments, editor: null, lastEditedAt: null });

/** A checkout with an origin, a board folder outside it, and the ledger run inside it, as in ledger.test.mjs. */
function project() {
  const dir = tmp("onrails-ledger-loop-"), home = tmp("onrails-ledger-loop-home-");
  const git = (args, hhmm = "08:00") => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { env: safeEnv({ GIT_AUTHOR_DATE: at(hhmm), GIT_COMMITTER_DATE: at(hhmm) }), stdio: ["ignore", "pipe", "ignore"] });
  git(["init", "-q", "-b", "main"]);
  git(["remote", "add", "origin", "https://github.com/acme/app"]);
  git(["commit", "-q", "--allow-empty", "-m", "start"]);
  git(["update-ref", "refs/remotes/origin/main", "HEAD"]);
  const run = (args, now = LAUNCH) => spawnSync(process.execPath, [LEDGER, ...args, "--project", "app"], { cwd: dir, encoding: "utf8", env: safeEnv({ HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: "", ONRAILS_NOW: now, ONRAILS_TRUSTED_ACCOUNTS: "me" }) });
  const lists = (comments = []) => {
    writeFileSync(join(dir, "issues.json"), JSON.stringify([issue(comments)]));
    writeFileSync(join(dir, "prs.json"), "[]");
    return ["--github", "issues.json", "--github", "prs.json"];
  };
  /** Runs add with a loop row's defaults under `fields`. */
  const tryAdd = (fields) => {
    const row = { job: "loop coordinator", kind: "agent", where: "visible", check_by: "2026-11-28T00:00Z", ...fields };
    return run(["add", ...Object.entries(row).map(([k, v]) => `${k}=${v}`)]);
  };
  const add = (fields) => {
    const r = tryAdd(fields);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return r.stdout.trim();
  };
  const check = (flags, now) => {
    const r = run(["check", ...flags, "--json"], now);
    const found = JSON.parse(r.stdout);
    assert.equal(r.status, found.length ? 1 : 0, "exit 1 exactly when a row needs action");
    return found.map((f) => [f.id, f.status, f.detail]);
  };
  const file = join(home, ".onrails", "boards", "app.ledger.jsonl");
  const ledger = () => (existsSync(file) ? readFileSync(file, "utf8") : "");
  /** A commit on origin/main at `hhmm`. */
  const commit = (hhmm) => {
    git(["commit", "-q", "--allow-empty", "-m", "work"], hhmm);
    git(["update-ref", "refs/remotes/origin/main", "HEAD"]);
  };
  return { run, lists, tryAdd, add, check, file, ledger, commit };
}

test("AC-1662-1: WHEN add gets every=1 on an agent, session or remote row THEN the row is added and list shows every 1 h", () => {
  const p = project();
  for (const kind of LOOPS) {
    const id = p.add({ kind, job: `loop ${kind}`, every: 1, proof: "commit:main" });
    assert.match(p.run(["list"]).stdout, new RegExp(`^${id} · ${kind} · loop ${kind} · .* · every 1 h$`, "m"));
  }
  const half = p.add({ every: 0.5, proof: "commit:main", job: "half" });
  assert.match(p.run(["list"]).stdout, new RegExp(`^${half} · agent · half · .* · every 0.5 h$`, "m"), "a fraction works");
});

test("AC-1662-2: WHEN add gets every= on a builder row THEN it exits 2 and the ledger is unchanged", () => {
  const p = project();
  p.add({ every: 1, proof: "commit:main" });
  const before = p.ledger();
  for (const fields of [{ kind: "builder", every: 1 }, { every: 0 }, { every: "soon" }]) {
    const r = p.tryAdd({ proof: "commit:main", job: "another", ...fields });
    assert.equal(r.status, 2, JSON.stringify(fields));
    assert.match(r.stderr, /every= is a number of hours, on an owner-ask, agent, session or remote row/);
  }
  assert.equal(p.ledger(), before);
});

test("AC-1662-3: WHEN a loop's row has seen its proof once and more than every hours pass with no newer proof THEN check prints standing-missed and exits 1", () => {
  const p = project();
  const id = p.add({ every: 1, proof: "comment:5:Status ·" });
  const once = p.lists([comment("10:30", "Status · started")]);
  assert.deepEqual(p.check(once, at("11:29")), [], "inside the hour after the proof");
  assert.deepEqual(p.check(once, at("11:31")), [[id, "standing-missed", "no proof comment:5:Status · in 1 h, since 2026-11-27 10:30 UTC"]]);
  assert.deepEqual(p.check(p.lists([comment("10:30", "Status · started"), comment("11:20", "Status · two")]), at("11:31")), [], "a newer proof");
  // With no proof at all, the hour counts from the launch.
  assert.deepEqual(p.check(p.lists(), at("11:01")), [[id, "standing-missed", "no proof comment:5:Status · in 1 h, since 2026-11-27 10:00 UTC"]]);
});

test("AC-1662-4: WHEN add gets proof=receipt:<ID> or or=receipt:<ID> with every= on one of the three kinds THEN it exits 2 and says a receipt proves a start, once", () => {
  const p = project();
  for (const kind of LOOPS) {
    for (const fields of [{ proof: `receipt:${REF}` }, { proof: "commit:main", or: `receipt:${REF}` }]) {
      const r = p.tryAdd({ kind, every: 1, ...fields });
      assert.equal(r.status, 2, `${kind} ${JSON.stringify(fields)}`);
      assert.match(r.stderr, ONCE);
    }
  }
  assert.equal(p.ledger(), "", "nothing written");
  // A receipt still proves the start, in alive=, and still names the row.
  assert.equal(p.add({ every: 1, proof: "commit:main", alive: `receipt:${REF}` }), REF);
});

test("AC-1662-5: WHEN a row has or= and one of its two proofs is newer than every hours THEN check prints nothing for it", () => {
  const p = project();
  p.add({ every: 1, proof: "commit:main", or: "comment:5:Status ·" });
  assert.deepEqual(p.check(p.lists([comment("11:10", "Status · working")]), at("11:50")), [], "the or= proof is fresh");
  p.commit("11:20");
  assert.deepEqual(p.check(p.lists([comment("10:10", "Status · started")]), at("12:10")), [], "the proof= proof is fresh");
});

test("AC-1662-6: WHEN a row has or= and both proofs are older than every hours THEN check prints standing-missed", () => {
  const p = project();
  const id = p.add({ every: 1, proof: "commit:main", or: "comment:5:Status ·" });
  p.commit("10:40");
  const flags = p.lists([comment("10:20", "Status · started")]);
  assert.deepEqual(p.check(flags, at("11:39")), []);
  assert.deepEqual(p.check(flags, at("11:41")), [[id, "standing-missed", "no proof commit:main or comment:5:Status · in 1 h, since 2026-11-27 10:40 UTC"]]);
  assert.match(p.run(["list"]).stdout, / · every 1 h · or comment:5:Status ·$/m, "list shows the second proof");
});

test("AC-1662-7: WHEN add gets or= without every= THEN it exits 2", () => {
  const p = project();
  for (const fields of [{ or: "comment:5:Status ·" }, { kind: "builder", or: "commit:main" }, { every: 1, or: "nonsense" }]) {
    const r = p.tryAdd({ proof: "commit:main", ...fields });
    assert.equal(r.status, 2, JSON.stringify(fields));
  }
  assert.match(p.tryAdd({ proof: "commit:main", or: "commit:main" }).stderr, /or= is a second proof for a row that stands: it needs every=/);
  assert.equal(p.ledger(), "");
});

test("AC-1662-8: WHEN end <id> --why names a loop's row THEN the row leaves check and list, and the appended entry holds the reason", () => {
  const p = project();
  const id = p.add({ every: 1, proof: "commit:main" });
  const other = p.add({ kind: "session", job: "still running", every: 1, proof: "commit:main" });
  const flags = p.lists();
  assert.deepEqual(p.check(flags, at("12:00")).map(([i]) => i), [id, other]);
  const r = p.run(["end", id, "--why", "no ready work left"], at("12:00"));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), `ended ${id}`);
  assert.deepEqual(p.check(flags, at("12:00")).map(([i]) => i), [other]);
  assert.doesNotMatch(p.run(["list"]).stdout, new RegExp(id));
  assert.deepEqual(JSON.parse(p.ledger().trim().split("\n").at(-1)), { op: "end", id, at: at("12:00").replace(":00Z", ":00.000Z"), why: "no ready work left" });
  // close on a loop's row points to end.
  const close = p.run(["close", other, ...flags], at("12:00"));
  assert.equal(close.status, 1);
  assert.match(close.stderr, /end it with --why/);
});

test("AC-1662-9: WHEN end names an owner-ask row, a row without every=, or has no reason THEN it refuses and the row stays open", () => {
  const p = project();
  const ask = p.add({ kind: "owner-ask", job: "pick a name", every: 3, proof: "comment:5:Name ·" });
  const once = p.add({ job: "one-off agent", proof: "commit:main" });
  const loop = p.add({ job: "the loop", every: 1, proof: "commit:main" });
  const before = p.ledger();
  const refusals = [[ask, ["--why", "done"], /owner-ask row: only withdraw/], [once, ["--why", "done"], /doesn't stand/],
    [loop, [], /end needs --why/], [loop, ["--why", "  "], /end needs --why/], [loop, ["--why", "line one\nline two"], /end needs --why/]];
  for (const [id, why, message] of refusals) {
    const r = p.run(["end", id, ...why]);
    assert.equal(r.status, 2, `${id} ${JSON.stringify(why)}`);
    assert.match(r.stderr, message);
  }
  assert.equal(p.ledger(), before);
  const listed = p.run(["list"]).stdout;
  for (const id of [ask, once, loop]) assert.match(listed, new RegExp(`^${id} · `, "m"));
});

test("AC-1662-10: WHEN a ledger file from before this change is read THEN check and list print what they print today", () => {
  const p = project();
  const row = (id, more) => JSON.stringify({ op: "add", id, job: "build #5", kind: "builder", where: "visible", proof: "pr:feat/5-x", launched: "2026-11-27T10:00:00.000Z", alive_by: "2026-11-27T10:05:00.000Z", check_by: "2026-11-27T12:00:00.000Z", ...more });
  const lines = [
    row("handoff-000000010-00000@r1"),
    row("ask-000000011-00000@r1", { job: "pick a name", kind: "owner-ask", proof: "comment:5:Name ·", every: 3 }),
    row("handoff-000000012-00000@r1", { job: "closed one" }),
    JSON.stringify({ op: "close", id: "handoff-000000012-00000@r1", at: "2026-11-27T11:00:00.000Z" }),
    row("handoff-000000013-00000@r1", { job: "called off" }),
    JSON.stringify({ op: "withdraw", id: "handoff-000000013-00000@r1", at: "2026-11-27T11:00:00.000Z", words: "drop it" }),
    "not json",
  ];
  mkdirSync(dirname(p.file), { recursive: true });
  writeFileSync(p.file, `${lines.join("\n")}\n`);
  // Pinned from main's ledger.mjs at da5b683c, run on this file.
  const check = p.run(["check", ...p.lists()], at("13:30"));
  assert.equal(check.status, 1);
  assert.equal(check.stdout, [
    "overdue · handoff-000000010-00000@r1 · build #5 · no proof pr:feat/5-x by 2026-11-27 12:00 UTC",
    "standing-missed · ask-000000011-00000@r1 · pick a name · no proof comment:5:Name · in 3 h, since 2026-11-27 10:00 UTC",
    `damaged · ledger line 7 · ${p.file} · can't be read`,
    "",
  ].join("\n"));
  assert.equal(p.run(["list"]).stdout, [
    "handoff-000000010-00000@r1 · builder · build #5 · check by 2026-11-27 12:00 UTC · alive by 2026-11-27 10:05 UTC",
    "ask-000000011-00000@r1 · owner-ask · pick a name · check by 2026-11-27 12:00 UTC · alive by 2026-11-27 10:05 UTC · every 3 h",
    `damaged · ledger line 7 · ${p.file} · can't be read`,
    "",
  ].join("\n"));
});
