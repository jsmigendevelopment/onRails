// #2321: a stable operation key per launch, and a lookup of the original attempt before any relaunch. A replacement
// coordinator that can't see a worker must not read that as "never started".
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const SCRIPTS = new URL("../../.agents/skills/coordinate/scripts/", import.meta.url);
const KEY = fileURLToPath(new URL("launch-op.mjs", SCRIPTS));
const LEDGER = fileURLToPath(new URL("ledger.mjs", SCRIPTS));
const at = (hhmm) => `2026-12-18T${hhmm}:00Z`;
const HEAD = "a".repeat(40), NEW_HEAD = "b".repeat(40);
const KEY_G1 = `op-2321-${"a".repeat(12)}-g1-builder`;

/** A work folder, a board folder outside it, a ledger row dispatched at generation 1, and the two scripts run there. */
function project() {
  const dir = tmp("onrails-launch-key-"), home = tmp("onrails-launch-key-home-");
  const env = (now) => safeEnv({ HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: "", ONRAILS_NOW: now });
  const node = (script, args, now = at("10:00")) => spawnSync(process.execPath, [script, ...args, "--project", "app"], { cwd: dir, encoding: "utf8", env: env(now) });
  const added = node(LEDGER, ["add", "job=build #2321", "kind=session", "where=detached", "proof=pr:feat/2321-x", `check_by=${at("14:00")}`]);
  assert.equal(added.status, 0, added.stderr);
  const row = added.stdout.trim();
  assert.equal(node(LEDGER, ["dispatch", row, "1"]).status, 0);
  const run = (args, now) => node(KEY, args, now);
  /** The ledger's open rows, as `ledger.mjs list --json` prints them, saved for --ledger. */
  const ledger = () => {
    const r = node(LEDGER, ["list", "--json"]);
    writeFileSync(join(dir, "ledger.json"), r.stdout);
    return join(dir, "ledger.json");
  };
  const open = (fields = {}, now = at("10:00")) => {
    const f = { issue: 2321, head: HEAD, generation: 1, role: "builder", row, dest: "cloud-session", account: "acme", ...fields };
    return run(["open", ...Object.entries(f).flatMap(([k, v]) => [`--${k}`, String(v)])], now);
  };
  /** Writes what the destination answered and looks the key up against it and the ledger. */
  const lookup = (readback, { now = at("10:20"), key = KEY_G1, extra = [] } = {}) => {
    const answer = { dest: "cloud-session", account: "acme", scope: "all", complete: true, status: "ok", at: now, items: [], ...readback };
    writeFileSync(join(dir, "readback.json"), JSON.stringify(answer));
    return run(["lookup", key, "--readback", join(dir, "readback.json"), "--ledger", ledger(), ...extra], now);
  };
  const file = join(home, ".onrails", "boards", "app.launch-keys.jsonl");
  return { dir, row, run, open, lookup, ledger, file, env, node };
}

/** The decision word lookup printed first. */
const decision = (r) => r.stdout.trim().split(" ")[0];

test("AC-1: WHEN a launch is requested THEN it gets an operation key from issue, head, assignment generation and role, written before the launch call", () => {
  const p = project();
  const r = p.open();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), KEY_G1);
  const [entry] = readFileSync(p.file, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(entry.op, "open");
  assert.equal(entry.key, KEY_G1);
  assert.deepEqual([entry.issue, entry.head, entry.generation, entry.role, entry.row], [2321, HEAD, 1, "builder", p.row]);
  assert.equal(entry.opened, at("10:00").replace(":00Z", ":00.000Z"));
  // The same operation asked again is the same key, and it is refused: it is already open, so look it up instead.
  const again = p.open();
  assert.equal(again.status, 1);
  assert.match(again.stderr, /already open/);
  // A key nothing could match is never written.
  for (const bad of [{ head: "main" }, { role: "Builder!" }, { issue: 0 }, { generation: "x" }]) {
    assert.equal(p.open({ ...bad, role: bad.role ?? "reviewer" }).status, 2, JSON.stringify(bad));
  }
});

test("AC-2: WHEN a replacement coordinator finds an open key with no visible worker THEN it looks up the original attempt (ledger plus readback) and relaunches only on a definite not-started", () => {
  const p = project();
  assert.equal(p.open().status, 0);
  const running = p.lookup({ items: [{ key: KEY_G1, state: "idle" }] });
  assert.equal(running.status, 1, running.stdout + running.stderr);
  assert.equal(decision(running), "running");
  const notStarted = p.lookup({});
  assert.equal(notStarted.status, 0, notStarted.stdout + notStarted.stderr);
  assert.equal(decision(notStarted), "relaunch");
  // The decision closed the key, so a second lookup can't authorise a second relaunch.
  assert.equal(p.lookup({}).status, 2);
  assert.equal(p.run(["list", "--json"]).stdout.trim(), "[]");
});

test("AC-2: WHEN the ledger shows the row proved, or a later generation already dispatched THEN the lookup does not relaunch", () => {
  const p = project();
  assert.equal(p.open().status, 0);
  assert.equal(p.node(LEDGER, ["retry", p.row, "1", "--words", "owner: retry it"]).status, 0);
  const later = p.lookup({});
  assert.equal(decision(later), "superseded");
  assert.equal(later.status, 1);
  const q = project();
  assert.equal(q.open().status, 0);
  assert.equal(q.node(LEDGER, ["withdraw", q.row, "--words", "owner: drop it"]).status, 0);
  const done = q.lookup({});
  assert.equal(decision(done), "done");
  assert.equal(done.status, 1);
});

test("AC-3: WHEN the lookup is inconclusive (pending, timeout) THEN it holds and re-checks next sweep", () => {
  const p = project();
  assert.equal(p.open().status, 0);
  for (const readback of [{ status: "pending" }, { status: "timeout" }, { status: "error" }]) {
    const r = p.lookup(readback);
    assert.equal(r.status, 1, JSON.stringify(readback));
    assert.equal(decision(r), "hold", JSON.stringify(readback));
  }
  // Too soon after the launch: a queue can still say pending after 8 s and launch later.
  assert.equal(decision(p.lookup({}, { now: at("10:01") })), "hold");
  assert.match(p.run(["list"]).stdout, new RegExp(KEY_G1));
  // The next sweep gets a definite answer.
  assert.equal(decision(p.lookup({}, { now: at("10:30") })), "relaunch");
});

/** Runs the script in the background and resolves with its exit code. */
function background(p, args, now) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [KEY, ...args, "--project", "app"], { cwd: p.dir, env: p.env(now), stdio: "ignore" });
    child.on("close", (code) => done(code));
  });
}

test("AC-4: a replay of eight cases gives zero duplicate launches, and the positive retry cases still relaunch", async () => {
  let launches = 0;
  /** One coordinator's sweep over an open key: it launches only on lookup's exit 0. */
  const sweep = (p, readback, opts) => {
    const r = p.lookup(readback, opts);
    if (r.status === 0) launches++;
    return decision(r);
  };
  const cases = {
    // The coordinator forgot its launch: asking for the same key again is refused, and the readback finds the worker.
    compaction: (p) => [p.open().status, sweep(p, { items: [{ key: KEY_G1 }] })],
    "empty child list": (p) => sweep(p, { scope: "children" }),
    "wrong account": (p) => sweep(p, { account: "other" }),
    "lost reply": (p) => [sweep(p, { status: "pending" }), sweep(p, { status: "timeout" })],
    "changed head": (p) => sweep(p, {}, { extra: ["--head", NEW_HEAD] }),
    "incomplete pagination": (p) => sweep(p, { complete: false }),
  };
  const expected = { compaction: [1, "running"], "empty child list": "hold", "wrong account": "hold", "lost reply": ["hold", "hold"], "changed head": "superseded", "incomplete pagination": "hold" };
  for (const [name, play] of Object.entries(cases)) {
    const p = project();
    assert.equal(p.open().status, 0, name);
    assert.deepEqual(play(p), expected[name], name);
  }
  assert.equal(launches, 0, "no duplicate launch in the negative cases");

  // Simultaneous claims: two coordinators open the same key, then both decide to relaunch it. One wins each time.
  const p = project();
  const fields = ["--issue", "2321", "--head", HEAD, "--generation", "1", "--role", "builder", "--row", p.row, "--dest", "cloud-session", "--account", "acme"];
  const opened = await Promise.all([background(p, ["open", ...fields], at("10:00")), background(p, ["open", ...fields], at("10:00"))]);
  assert.deepEqual(opened.sort(), [0, 1]);
  writeFileSync(join(p.dir, "rb.json"), JSON.stringify({ dest: "cloud-session", account: "acme", scope: "all", complete: true, status: "ok", at: at("10:20"), items: [] }));
  const lookupArgs = ["lookup", KEY_G1, "--readback", join(p.dir, "rb.json"), "--ledger", p.ledger()];
  const decided = await Promise.all([background(p, lookupArgs, at("10:20")), background(p, lookupArgs, at("10:20"))]);
  assert.equal(decided.filter((code) => code === 0).length, 1, "one relaunch, not two");
  launches += 1;

  // Definite refusal: the destination said no at launch time, so relaunching is right even before the settle time.
  const refused = project();
  assert.equal(refused.open().status, 0);
  assert.equal(refused.run(["note", KEY_G1, "--outcome", "refused", "--why", "create_session: 403 not allowed"]).status, 0);
  assert.equal(sweep(refused, { status: "pending" }, { now: at("10:01") }), "relaunch");
  // A definite not-started, read back in full from the right account and place.
  const absent = project();
  assert.equal(absent.open().status, 0);
  assert.equal(sweep(absent, {}), "relaunch");
  assert.equal(launches, 3, "only the positive retry cases relaunch, once each");
});

// #3618: a moved head or generation doesn't settle the original launch. Its key holds until the evidence does.
const KEY_NEW = `op-2321-${"b".repeat(12)}-g1-builder`;

test("#3618 AC-1: unresolved predecessor survives revision change", () => {
  for (const advance of ["head", "generation"]) {
    const p = project();
    assert.equal(p.open().status, 0, advance);
    // The start lost its reply: no note. Then the head or the ledger generation moves before a conclusive readback.
    let extra = [];
    if (advance === "head") extra = ["--head", NEW_HEAD];
    else assert.equal(p.node(LEDGER, ["retry", p.row, "1", "--words", "owner: retry it"]).status, 0);
    for (const readback of [{ status: "pending" }, { status: "timeout" }, { complete: false }, {}]) {
      const now = readback.status || readback.complete === false ? at("10:20") : at("10:05"); // {} is read too soon
      const r = p.lookup(readback, { now, extra });
      assert.equal(r.status, 1, `${advance} ${JSON.stringify(readback)}`);
      assert.equal(decision(r), "hold", `${advance} ${JSON.stringify(readback)}: ${r.stdout}`);
    }
    // The key survives a restart: a fresh process still lists it from the file.
    assert.deepEqual(JSON.parse(p.run(["list", "--json"]).stdout).map((k) => k.key), [KEY_G1], advance);
    // A replacement for the same issue and role can't open beside it.
    const fields = advance === "head" ? { head: NEW_HEAD } : { generation: 2 };
    const replacement = p.open(fields, at("10:21"));
    assert.equal(replacement.status, 1, advance);
    assert.match(replacement.stderr, /already open/);
  }
});

test("#3618 AC-2: original destination owns reconciliation", () => {
  const p = project();
  assert.equal(p.open().status, 0);
  // Found on its own account and destination: running, after a lost reply and a moved head alike. Nothing launches.
  for (const extra of [[], ["--head", NEW_HEAD]]) {
    const r = p.lookup({ items: [{ key: KEY_G1 }] }, { extra });
    assert.equal(r.status, 1);
    assert.equal(decision(r), "running", JSON.stringify(extra));
  }
  // Another account's or destination's listing settles nothing, whether it shows the key or not.
  for (const other of [{ account: "other" }, { dest: "worktree" }]) {
    for (const items of [[{ key: KEY_G1 }], []]) {
      for (const extra of [[], ["--head", NEW_HEAD]]) {
        const r = p.lookup({ ...other, items }, { extra });
        assert.equal(r.status, 1);
        assert.equal(decision(r), "hold", `${JSON.stringify(other)} ${items.length} ${extra.join(" ")}`);
      }
    }
  }
  assert.deepEqual(JSON.parse(p.run(["list", "--json"]).stdout).map((k) => k.key), [KEY_G1]);
});

test("#3618 AC-3: settled predecessor releases once", async () => {
  // Conclusively absent through the authoritative readback: the obsolete key closes, and of two concurrent
  // replacements for the new head only one opens.
  const p = project();
  assert.equal(p.open().status, 0);
  const absent = p.lookup({}, { extra: ["--head", NEW_HEAD] });
  assert.equal(absent.status, 1, "superseded launches nothing itself");
  assert.equal(decision(absent), "superseded", absent.stdout);
  assert.equal(p.run(["list", "--json"]).stdout.trim(), "[]");
  const fields = ["--issue", "2321", "--head", NEW_HEAD, "--generation", "1", "--role", "builder", "--row", p.row, "--dest", "cloud-session", "--account", "acme"];
  const opened = await Promise.all([background(p, ["open", ...fields], at("10:21")), background(p, ["open", ...fields], at("10:21"))]);
  assert.deepEqual(opened.sort(), [0, 1], "one replacement, not two");
  assert.deepEqual(JSON.parse(p.run(["list", "--json"]).stdout).map((k) => k.key), [KEY_NEW]);

  // A definite refusal settles it too, even with the readback still pending, after the ledger moved on.
  const q = project();
  assert.equal(q.open().status, 0);
  assert.equal(q.run(["note", KEY_G1, "--outcome", "refused", "--why", "create_session: 403 not allowed"]).status, 0);
  assert.equal(q.node(LEDGER, ["retry", q.row, "1", "--words", "owner: retry it"]).status, 0);
  const refused = q.lookup({ status: "pending" }, { now: at("10:01") });
  assert.equal(decision(refused), "superseded", refused.stdout);
  assert.equal(q.run(["list", "--json"]).stdout.trim(), "[]");
  assert.equal(q.open({ generation: 2 }, at("10:02")).status, 0, "the next generation opens once the old key closed");
});

test("#3618 AC-4: independent operation remains eligible", () => {
  const p = project();
  assert.equal(p.open().status, 0);
  assert.equal(decision(p.lookup({ status: "pending" }, { extra: ["--head", NEW_HEAD] })), "hold");
  // A held key blocks only its own issue and role.
  assert.equal(p.open({ issue: 2322 }).status, 0, "another issue");
  assert.equal(p.open({ role: "reviewer" }).status, 0, "another role");
  assert.equal(p.open({ head: NEW_HEAD }).status, 1, "the same issue and role");
  assert.equal(JSON.parse(p.run(["list", "--json"]).stdout).length, 3);
});
