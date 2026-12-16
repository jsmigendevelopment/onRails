// #1419: the launch ledger. A row says what was launched and what proves it ran; check lists the rows that need action
// and close takes a row out only once its proof is seen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const LEDGER = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/ledger.mjs", import.meta.url));
const LAUNCH = "2026-11-27T10:00:00Z";
const at = (hhmm) => `2026-11-27T${hhmm}:00Z`;
const REF = "handoff-000000010-00000@r1";

const comment = (hhmm, body, login = "me") => ({ author: { login }, createdAt: at(hhmm), body, editor: null, lastEditedAt: null });
const issue = (number, comments) => ({ number, title: `Issue ${number}`, body: "", author: { login: "acme" }, createdAt: at("08:00"), comments, editor: null, lastEditedAt: null });
const pull = (hhmm, more = {}) => ({ number: 40, headRefName: "feat/5-x", author: { login: "me" }, createdAt: at(hhmm), isCrossRepository: false, ...more });

/** A checkout with an origin, a board folder outside it, and the ledger run inside it. */
function project() {
  const dir = tmp("onrails-ledger-"), home = tmp("onrails-ledger-home-");
  const git = (args, hhmm = "08:00") => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { env: safeEnv({ GIT_AUTHOR_DATE: at(hhmm), GIT_COMMITTER_DATE: at(hhmm) }), stdio: ["ignore", "pipe", "ignore"] });
  git(["init", "-q", "-b", "main"]);
  git(["remote", "add", "origin", "https://github.com/acme/app"]);
  git(["commit", "-q", "--allow-empty", "-m", "start"]);
  const run = (args, now = LAUNCH) => spawnSync(process.execPath, [LEDGER, ...args, "--project", "app"], { cwd: dir, encoding: "utf8", env: safeEnv({ HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: "", ONRAILS_NOW: now, ONRAILS_TRUSTED_ACCOUNTS: "me" }) });
  /** Writes the sweep's two lists and returns their --github flags. */
  const lists = (issues = [], prs = []) => {
    writeFileSync(join(dir, "issues.json"), JSON.stringify(issues));
    writeFileSync(join(dir, "prs.json"), JSON.stringify(prs));
    return ["--github", "issues.json", "--github", "prs.json"];
  };
  /** Adds a builder row and returns its ID. */
  const add = (fields, now) => {
    const row = { job: "build #5", kind: "builder", where: "visible", check_by: at("12:00"), ...fields };
    const r = run(["add", ...Object.entries(row).map(([k, v]) => `${k}=${v}`)], now);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return r.stdout.trim();
  };
  const check = (flags, now) => {
    const r = run(["check", ...flags, "--json"], now);
    assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
    const found = JSON.parse(r.stdout);
    assert.equal(r.status, found.length ? 1 : 0, "exit 1 exactly when a row needs action");
    return found.map((f) => [f.id, f.status]);
  };
  const file = join(home, ".onrails", "boards", "app.ledger.jsonl");
  return { dir, git, run, lists, add, check, file };
}

test("AC-1419-1: WHEN a pr: row's check-by time passes with no matching open pull request THEN check prints it as overdue and exits 1", () => {
  const p = project();
  const id = p.add({ proof: "pr:feat/5-x" });
  const near = [pull("09:00"), pull("10:30", { isCrossRepository: true }), pull("10:30", { author: { login: "stranger" } }), pull("10:30", { state: "CLOSED" }), pull("10:30", { headRefName: "feat/6-y" })];
  const flags = p.lists([], near);
  const r = p.run(["check", ...flags], at("12:01"));
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.stdout.trim(), `overdue · ${id} · build #5 · no proof pr:feat/5-x by 2026-11-27 12:00 UTC`);
});

test("AC-1419-2: WHEN a matching pull request newer than the launch is listed THEN check prints nothing for the row and close closes it", () => {
  const p = project();
  const id = p.add({ proof: "pr:feat/5-x" });
  const flags = p.lists([], [pull("10:30")]);
  const quiet = p.run(["check", ...flags], at("12:01"));
  assert.deepEqual([quiet.status, quiet.stdout], [0, ""], quiet.stderr);
  const closed = p.run(["close", id, ...flags], at("12:02"));
  assert.equal(closed.status, 0, closed.stdout + closed.stderr);
  assert.deepEqual(p.check(p.lists(), at("12:03")), [], "a closed row is gone, with or without its proof");
});

test("AC-1419-3: WHEN close runs on a row whose proof is not seen THEN it refuses, names the missing proof, and the row stays open", () => {
  const p = project();
  const id = p.add({ proof: "pr:feat/5-x" });
  const r = p.run(["close", id, ...p.lists()], at("10:01"));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /pr:feat\/5-x/);
  assert.deepEqual(p.check(p.lists(), at("12:01")), [[id, "overdue"]]);
  for (const missing of ["proof", "check_by"]) {
    const fields = ["job=x", "kind=builder", "where=visible", "proof=pr:a", `check_by=${at("12:00")}`].filter((f) => !f.startsWith(`${missing}=`));
    const refused = p.run(["add", ...fields]);
    assert.equal(refused.status, 2, missing);
    assert.match(refused.stderr, new RegExp(missing));
  }
  assert.equal(readFileSync(p.file, "utf8").trim().split("\n").length, 1, "a refused row writes nothing");
});

test("AC-1419-4: WHEN a row's alive_by time passes with no alive proof THEN check prints stuck-start, though check_by is still ahead", () => {
  const p = project();
  const id = p.add({ proof: "pr:feat/5-x", alive: "comment:5:Started ·" });
  assert.deepEqual(p.check(p.lists(), at("10:04")), [], "alive_by is 5 minutes after launch");
  assert.deepEqual(p.check(p.lists(), at("10:06")), [[id, "stuck-start"]]);
  assert.deepEqual(p.check(p.lists([issue(5, [comment("10:02", "Started · builder")])]), at("10:06")), []);
  // No alive field: only the proof itself shows the job started.
  const bare = p.add({ proof: "pr:feat/6-y", alive_by: at("10:20") });
  assert.deepEqual(p.check(p.lists([issue(5, [comment("10:02", "Started · builder")])]), at("10:21")), [[bare, "stuck-start"]]);
});

test("AC-1419-5: WHEN a Got it receipt names the row's ID and current revision, from the intended actor after the row, THEN the receipt: proof holds, and otherwise it doesn't", () => {
  const p = project();
  p.add({ proof: `receipt:${REF}` });
  const record = (ref, hhmm = "09:59") => comment(hhmm, `Handoff · ${ref} · main → builder · check by 2026-11-27 11:00 UTC`);
  const receipt = (head, hhmm = "10:05") => comment(hhmm, `Got it · ${head} · My reading: build it.`);
  const close = (comments) => p.run(["close", REF, ...p.lists([issue(5, comments)])], at("10:10")).status;
  const refused = {
    "no ID": [record(REF), receipt("builder")],
    "another ID": [record(REF), receipt("handoff-000000011-00000@r1 · builder")],
    "superseded revision": [record(REF), record("handoff-000000010-00000@r2", "10:01"), receipt(`${REF} · builder`)],
    "another actor": [record(REF), receipt(`${REF} · reviewer`)],
    "before the row": [record(REF), receipt(`${REF} · builder`, "09:59")],
    "untrusted": [record(REF), comment("10:05", `Got it · ${REF} · builder · My reading: x`, "stranger")],
    "no record": [receipt(`${REF} · builder`)],
  };
  for (const [why, comments] of Object.entries(refused)) assert.equal(close(comments), 1, why);
  const unnamed = p.run(["add", "job=x", "kind=agent", "where=visible", "proof=comment:5:Got it · builder", `check_by=${at("12:00")}`]);
  assert.equal(unnamed.status, 2, "a comment: proof can't stand in for a receipt");
  assert.equal(close([record(REF), receipt(`${REF} · builder`, "11:30")]), 0, "late for the handoff still proves it ran");
});

test("AC-1419-6: WHEN the launch carries a #1423 ask or handoff ID THEN add uses it as the row ID and makes no second one", () => {
  const p = project();
  assert.equal(p.add({ id: REF, proof: "pr:a" }), REF);
  const carried = "handoff-000000012-00000@r2";
  assert.equal(p.add({ proof: `receipt:${carried}` }), carried);
  assert.match(p.add({ proof: "pr:b" }), /^handoff-[0-9a-v]{9}-[0-9a-v]{5}@r1$/);
  assert.match(p.add({ proof: "merge:5", kind: "owner-ask" }), /^ask-[0-9a-v]{9}-[0-9a-v]{5}@r1$/);
  const again = p.run(["add", `id=${REF}`, "job=x", "kind=agent", "where=visible", "proof=pr:c", `check_by=${at("12:00")}`]);
  assert.equal(again.status, 2);
  assert.match(again.stderr, /already open/);
  const other = p.run(["add", "id=handoff-000000013-00000@r1", "job=x", "kind=agent", "where=visible", `proof=receipt:${carried}`, `check_by=${at("12:00")}`]);
  assert.equal(other.status, 2, "a receipt proof is for the row's own ID");
  assert.equal(readFileSync(p.file, "utf8").trim().split("\n").length, 4);
});

test("AC-1419-7: WHEN an every=3 owner-ask row has no proof for 3 h 1 min THEN check prints standing-missed; a proof inside the window prints nothing and the row stays open", () => {
  const p = project();
  const id = p.add({ kind: "owner-ask", every: 3, proof: "comment:5:Merged ·", check_by: at("13:00"), alive: "comment:5:Started ·" });
  const started = comment("10:01", "Started · loop");
  const none = p.lists([issue(5, [started])]);
  assert.deepEqual(p.check(none, at("12:59")), []);
  assert.deepEqual(p.check(none, at("13:01")), [[id, "standing-missed"]]);
  const flags = p.lists([issue(5, [started, comment("12:00", "Merged · #7")])]);
  assert.deepEqual(p.check(flags, at("14:00")), []);
  const close = p.run(["close", id, ...flags], at("14:00"));
  assert.equal(close.status, 1);
  assert.match(close.stderr, /withdraw/);
  assert.deepEqual(p.check(flags, at("15:01")), [[id, "standing-missed"]], "the row is still open, in its next window");
});

test("AC-1419-8: WHEN a proof comment comes from an account that is not the owner or approved THEN it does not count", () => {
  const p = project();
  const id = p.add({ proof: "comment:5:Done ·" });
  const outside = p.lists([issue(5, [comment("10:30", "Done · built", "stranger")])]);
  assert.deepEqual(p.check(outside, at("12:01")), [[id, "overdue"]]);
  for (const login of ["me", "acme"]) assert.deepEqual(p.check(p.lists([issue(5, [comment("10:30", "Done · built", login)])]), at("12:01")), [], login);
  assert.deepEqual(p.check(p.lists([issue(6, [comment("10:30", "Done · built")])]), at("12:01")), [[id, "overdue"]], "another issue");
  assert.deepEqual(p.check(p.lists([issue(5, [comment("09:30", "Done · built")])]), at("12:01")), [[id, "overdue"]], "older than the launch");
});

test("AC-1419-9: WHEN commit:, merge: and file: proofs are checked against a repo THEN only evidence newer than the launch counts", () => {
  const p = project();
  /** Commits on main (or a branch off it) and points origin's ref there. */
  const push = (branch, subject, hhmm, path) => {
    if (branch !== "main") p.git(["checkout", "-q", "-B", branch, "main"]);
    if (path) {
      mkdirSync(dirname(join(p.dir, path)), { recursive: true });
      writeFileSync(join(p.dir, path), subject);
      p.git(["add", path]);
    }
    p.git(["commit", "-q", "--allow-empty", "-m", subject], hhmm);
    p.git(["update-ref", `refs/remotes/origin/${branch}`, "HEAD"]);
    p.git(["checkout", "-q", "main"]);
  };
  push("main", "Older work (#7)", "09:00", "docs/old.md");
  push("feat/7-x", "work", "09:30");
  const proofs = ["commit:feat/7-x", "merge:7", "file:docs/old.md", "file:docs/new.md"];
  const ids = proofs.map((proof) => p.add({ proof }));
  const empty = p.add({ proof: "commit:feat/8-empty" });
  push("main", "Other work (#70)", "10:10");
  p.git(["update-ref", "refs/remotes/origin/feat/8-empty", "main"]);
  const open = () => p.check(p.lists(), at("12:01")).map(([id]) => id);
  assert.deepEqual(open(), [...ids, empty], "old evidence, #70 and main's own commits prove nothing");
  push("feat/7-x", "more work", "10:30");
  push("main", "New work (#7)", "10:40", "docs/new.md");
  assert.deepEqual(open(), [ids[2], empty], "docs/old.md has not changed since the launch");
});

test("AC-1419-10: WHEN withdraw closes a row THEN the row records the owner's words and check no longer lists it", () => {
  const p = project();
  const id = p.add({ proof: "pr:feat/5-x" });
  assert.equal(p.run(["withdraw", id]).status, 2, "no words");
  assert.equal(p.run(["withdraw", id, "--words", " "]).status, 2, "blank words");
  const r = p.run(["withdraw", id, "--words", "Don't build that."], at("11:00"));
  assert.equal(r.status, 0, r.stderr);
  const last = JSON.parse(readFileSync(p.file, "utf8").trim().split("\n").at(-1));
  assert.deepEqual([last.op, last.id, last.words], ["withdraw", id, "Don't build that."]);
  assert.deepEqual(p.check(p.lists(), at("12:01")), []);
  writeFileSync(p.file, `${readFileSync(p.file, "utf8")}{"op":"add",\n`);
  const damaged = p.run(["check", ...p.lists()], at("12:01"));
  assert.equal(damaged.status, 1, "a line it can't read is never a silently forgotten job");
  assert.match(damaged.stdout, /damaged · ledger line 3/);
});

test("AC-1419-11: WHEN add is given a destination inside the checkout THEN it refuses and writes nothing", () => {
  const p = project();
  mkdirSync(join(p.dir, "docs"));
  for (const folder of [join(p.dir, "boards"), join(p.dir, "..boards")]) {
    writeFileSync(join(p.dir, "docs", "profile.toml"), `[board]\ndir = "${folder.replaceAll("\\", "/")}"\n`);
    const r = p.run(["add", "job=x", "kind=agent", "where=visible", "proof=pr:a", `check_by=${at("12:00")}`]);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /inside the checkout/);
    assert.equal(existsSync(folder), false);
  }
  rmSync(join(p.dir, "docs"), { recursive: true });
});

test("AC-1535-1: WHEN a pr: row's pull request merged after the launch THEN close closes it, and a pull request from before the launch never does", () => {
  const p = project();
  const id = p.add({ proof: "pr:feat/5-x" });
  const merged = (opened, ended, more = {}) => pull(opened, { state: "MERGED", mergedAt: at(ended), ...more });
  const near = [
    merged("09:00", "09:30"), // merged before the launch
    merged("09:00", "10:30"), // opened before it: another job's work, whenever it merges
    merged("10:30", "11:00", { isCrossRepository: true }),
    merged("10:30", "11:00", { author: { login: "stranger" } }),
  ];
  const refused = p.run(["close", id, ...p.lists([], near)], at("11:30"));
  assert.equal(refused.status, 1, refused.stdout + refused.stderr);
  const flags = p.lists([], [merged("10:30", "11:00")]);
  assert.deepEqual(p.check(flags, at("12:01")), []);
  const closed = p.run(["close", id, ...flags], at("12:02"));
  assert.equal(closed.status, 0, closed.stdout + closed.stderr);
});

test("AC-1535-2: WHEN one ledger line is malformed THEN check reports it as damaged and still reports every other row", () => {
  const p = project();
  const id = p.add({ proof: "pr:feat/5-x" });
  const good = JSON.parse(readFileSync(p.file, "utf8"));
  const other = { ...good, id: "handoff-000000014-00000@r1" };
  const bad = [
    { ...other, proof: undefined },
    { ...other, proof: "nothing" },
    { ...other, proof: "commit:a..b" },
    { ...other, alive: "nothing" },
    { ...other, job: undefined },
    { ...other, launched: undefined },
    { ...other, alive_by: "soon" },
    { ...other, check_by: undefined },
    { ...other, every: null },
    { op: "close" },
    null,
  ];
  writeFileSync(p.file, `${readFileSync(p.file, "utf8")}${bad.map((line) => JSON.stringify(line)).join("\n")}\n`);
  assert.deepEqual(p.check(p.lists(), at("12:01")), [[id, "overdue"], ...bad.map((_, i) => [`ledger line ${i + 2}`, "damaged"])]);
});

/** Runs add with these fields over a good row's, and asserts it refuses, names the field and writes nothing. */
function refusedAdd(p, field, fields) {
  const row = { job: "x", kind: "owner-ask", where: "visible", proof: "pr:a", check_by: at("12:00"), ...fields };
  const r = p.run(["add", ...Object.entries(row).map(([k, v]) => `${k}=${v}`)]);
  const why = JSON.stringify(fields);
  assert.equal(r.status, 2, why + r.stdout + r.stderr);
  assert.match(r.stderr, new RegExp(`^ledger: ${field}\\b`), why);
  assert.equal(r.stderr.trimEnd().split("\n").length, 1, why);
  assert.equal(existsSync(p.file), false, why);
}

test("AC-1535-3: WHEN add gets a time that doesn't exist THEN it refuses, naming the field", () => {
  const p = project();
  for (const field of ["check_by", "alive_by", "launched"]) {
    for (const time of ["2026-02-30T12:00Z", "2026-04-31 12:00 UTC", "2027-02-29T12:00+01:00", "2026-11-27T24:00Z"]) refusedAdd(p, field, { [field]: time });
  }
  p.add({ proof: "pr:a", check_by: "2028-02-29T23:30-05:00" });
});

test("AC-1535-3: WHEN add gets a deadline before the launch THEN it refuses, naming the field", () => {
  const p = project();
  for (const field of ["check_by", "alive_by"]) refusedAdd(p, field, { [field]: at("09:59") });
  p.add({ proof: "pr:a", check_by: LAUNCH, alive_by: LAUNCH });
});

test("AC-1535-3: WHEN add gets a non-finite every THEN it refuses, naming the field", () => {
  const p = project();
  for (const every of ["Infinity", "1e999"]) refusedAdd(p, "every", { every });
});

test("AC-1535-3: WHEN add gets a commit: with .. or a character a ref can't hold THEN it refuses, naming the field", () => {
  const p = project();
  for (const name of ["a..b", "a...b", "..", "a b", "a~1", "a^", "a:b", "a?", "a*", "a[0]", "a\\b", "a@{1}", "a\tb"]) {
    refusedAdd(p, "proof", { proof: `commit:${name}` });
  }
  refusedAdd(p, "alive", { alive: "commit:a..b" });
  p.add({ proof: "commit:release/1.2" });
});

test("AC-1535-3: WHEN add gets a pr: or file: with a newline THEN it refuses on one line, naming the field", () => {
  const p = project();
  for (const proof of ["pr:a\nb", "pr:a\rb", "file:a\nb"]) {
    refusedAdd(p, "proof", { proof });
    refusedAdd(p, "alive", { alive: proof });
  }
});

test("AC-1535-4: WHEN a receipt is after its record but before the launch THEN it isn't proof", () => {
  const p = project();
  p.add({ proof: `receipt:${REF}` });
  const record = comment("09:00", `Handoff · ${REF} · main → builder · check by 2026-11-27 11:00 UTC`);
  const close = (hhmm) => p.run(["close", REF, ...p.lists([issue(5, [record, comment(hhmm, `Got it · ${REF} · builder · My reading: build it.`)])])], at("10:10")).status;
  assert.equal(close("09:30"), 1);
  assert.equal(close("10:05"), 0, "the same record and receipt prove it once the receipt is after the launch");
});

test("AC-1620-1: WHEN the ledger holds rows that were added, closed and withdrawn THEN ledger.mjs list prints only the open ones", () => {
  const p = project();
  assert.deepEqual([p.run(["list"]).status, p.run(["list"]).stdout, p.run(["list", "--json"]).stdout], [0, "", "[]\n"], "no ledger yet");
  const done = p.add({ proof: "pr:feat/5-x", job: "build #5" });
  const called = p.add({ proof: "pr:feat/6-y", job: "build #6" });
  const open = p.add({ proof: "pr:feat/7-z", job: "build #7", check_by: at("13:00") });
  const ask = p.add({ proof: "comment:9:Answered", job: "ask the owner", kind: "owner-ask", every: "3" });
  const closed = p.run(["close", done, ...p.lists([], [pull("10:30")])], at("11:00"));
  assert.equal(closed.status, 0, closed.stdout + closed.stderr);
  assert.equal(p.run(["withdraw", called, "--words", "Not that one."], at("11:00")).status, 0);

  const text = p.run(["list"], at("11:30"));
  assert.equal(text.status, 0, text.stderr);
  assert.deepEqual(text.stdout.trim().split("\n"), [
    `${open} · builder · build #7 · check by 2026-11-27 13:00 UTC · alive by 2026-11-27 10:05 UTC`,
    `${ask} · owner-ask · ask the owner · check by 2026-11-27 12:00 UTC · alive by 2026-11-27 10:05 UTC · every 3 h`,
  ]);
  const rows = JSON.parse(p.run(["list", "--json"], at("11:30")).stdout);
  assert.deepEqual(rows.map((r) => [r.id, r.job, r.kind, r.where, r.launched, r.check_by, r.alive_by, r.every]), [
    [open, "build #7", "builder", "visible", "2026-11-27T10:00:00.000Z", "2026-11-27T13:00:00.000Z", "2026-11-27T10:05:00.000Z", undefined],
    [ask, "ask the owner", "owner-ask", "visible", "2026-11-27T10:00:00.000Z", "2026-11-27T12:00:00.000Z", "2026-11-27T10:05:00.000Z", 3],
  ]);
  assert.ok(!text.stdout.includes(done) && !text.stdout.includes(called), "closed and withdrawn rows are gone");

  // A line it can't read is listed, as check lists it, so no job drops out of sight.
  writeFileSync(p.file, `${readFileSync(p.file, "utf8")}{"op":"add",\n`);
  const damaged = p.run(["list"], at("11:30"));
  assert.equal(damaged.status, 0, damaged.stderr);
  assert.match(damaged.stdout, /^damaged · ledger line 7 · .*app\.ledger\.jsonl · can't be read$/m);
  assert.deepEqual(JSON.parse(p.run(["list", "--json"], at("11:30")).stdout).at(-1).id, "ledger line 7");
});
