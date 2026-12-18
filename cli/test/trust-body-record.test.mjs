// #1943: where GitHub refuses GraphQL with HTTP 403, trust.mjs --issue shows a thread's own body when the repository
// owner's newest unedited body record carries its live hash (decision 1691-1). body-record.mjs missing lists the threads
// with no such record, by number only. A fake gh refuses GraphQL (or answers it) and answers REST by path from a table.
// Logins and links are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { fake, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { git, repo, run } from "./trust-fixtures.mjs";

const BODY_RECORD = fileURLToPath(new URL("../../.agents/skills/ask/scripts/body-record.mjs", import.meta.url));
const REPO_ID = 4242;
const API = "repos/acme/app";
const OWNER = { login: "acme-owner", type: "User" };
const POSTED = { created_at: "2026-12-05T10:00:00Z", updated_at: "2026-12-05T10:00:00Z" };
const EDITED = { created_at: "2026-12-05T10:00:00Z", updated_at: "2026-12-05T10:05:00Z" };
const BODY = "Goal: share a list.\n\nModules: src/share";
const SHOWN = "    Goal: share a list.\n    \n    Modules: src/share\n";
const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const line = (n, text) => `Body record for #${n}: sha256 ${sha(text)}`;

// A node ID the way GitHub writes one: prefix, then base64url msgpack [0, uint32 repoId, uint64 databaseId].
function nodeId(prefix, databaseId) {
  const bytes = Buffer.alloc(16);
  bytes[0] = 0x93;
  bytes[2] = 0xce;
  bytes.writeUInt32BE(REPO_ID, 3);
  bytes[7] = 0xcf;
  bytes.writeBigUInt64BE(BigInt(databaseId), 8);
  return prefix + bytes.toString("base64url");
}

const PROBE = `HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\n\r\n${JSON.stringify({ message: "GraphQL is not available here" })}`;

// GraphQL answers cfg.answer, or is refused with 403. REST answers by exact path (query included); null is a 404. The
// table's and the log's paths are written into the script, so the fake reads no environment name.
const fakeScript = (dir) => `#!/usr/bin/env node
const fs = require("fs");
const argv = process.argv.slice(2);
const host = argv.indexOf("--hostname");
if (host >= 0) argv.splice(host, 2);
fs.appendFileSync(${JSON.stringify(join(dir, "calls.log"))}, JSON.stringify(argv) + "\\n");
const cfg = JSON.parse(fs.readFileSync(${JSON.stringify(join(dir, "cfg.json"))}, "utf8"));
if (argv.includes("graphql")) {
  if (cfg.answer) { process.stdout.write(JSON.stringify(cfg.answer)); process.exit(0); }
  if (argv.includes("--include")) process.stdout.write(cfg.probe);
  process.exit(1);
}
const valued = ["--jq", "--input"];
const path = argv.filter((a, i) => a !== "api" && !a.startsWith("--") && !valued.includes(argv[i - 1])).at(-1);
if (!(path in cfg.api) || cfg.api[path] === null) { process.stderr.write("gh: Not Found (HTTP 404)\\n"); process.exit(1); }
const answer = cfg.api[path];
const jq = argv.includes("--jq") ? argv[argv.indexOf("--jq") + 1] : null;
if (jq === ".owner.login") process.stdout.write(answer.owner.login + "\\n");
else if (jq === ".id") process.stdout.write(answer.id + "\\n");
else if (jq === ".[]") process.stdout.write(answer.map((item) => JSON.stringify(item)).join("\\n"));
else process.stdout.write(JSON.stringify(answer));
`;

/** Writes the fake gh into bin, its table beside bin, and returns calls(): each argv so far. */
function writeGh(bin, api, answer) {
  const dir = dirname(bin);
  fake(bin, "gh", fakeScript(dir));
  writeFileSync(join(dir, "cfg.json"), JSON.stringify({ api: { [API]: { id: REPO_ID, owner: { login: "acme-owner" } }, ...api }, probe: PROBE, answer }));
  const log = join(dir, "calls.log");
  return () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
}

const issue = (n, body = BODY, more = {}) => ({ number: n, node_id: nodeId("I_", n), url: `https://api.github.com/${API}/issues/${n}`,
  title: `Secret title ${n}`, user: OWNER, body, ...POSTED, ...more });
const comment = (id, body, login = "acme-owner", more = {}) => ({ id, node_id: nodeId("IC_", id), user: { login, type: "User" }, body, ...POSTED, ...more });

/** The REST answers for a thread: the item, its comment list both ways it is read, and each comment's own record. */
function thread(item, comments, live = {}) {
  const n = item.number;
  return {
    [`${API}/issues/${n}`]: item,
    [`${API}/issues/${n}/comments`]: comments,
    [`${API}/issues/${n}/comments?per_page=100&page=1`]: comments,
    ...Object.fromEntries(comments.map((c) => [`${API}/issues/comments/${c.id}`, c])),
    ...live,
  };
}

/** trust.mjs --issue <n> on acme/app, run in a checkout whose origin is acme/app. helper-dev is an approved login. */
function trustIssue({ item = issue(8), comments = [], live = {}, api = {}, answer, json = false } = {}) {
  let calls;
  const r = run({}, ["--issue", String(item.number), "--repo", "acme/app", ...(json ? ["--json"] : [])], {
    gh: (bin) => { calls = writeGh(bin, { ...thread(item, comments, live), ...api }, answer); },
    setup: repo((work) => git(work, "remote", "add", "origin", "https://github.com/acme/app.git")),
    env: { ONRAILS_TRUSTED_ACCOUNTS: "helper-dev" },
  });
  return { ...r, calls: calls() };
}

const listReads = (calls) => calls.filter((argv) => argv.some((a) => a.includes("/comments?per_page=")));
const outside = (login = "acme-owner") => `- issue 8: outside issue from ${login} (not read)`;

/** Today's hostile line for issue 8, first, and no body or proof anywhere. */
function unread(r, login) {
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.split("\n")[0], outside(login));
  assert.doesNotMatch(r.stdout, /Goal: share|proved by/);
}

test("AC-1943-1: WHEN GraphQL answers 403 and the owner's newest unedited record matches the live body THEN trust.mjs --issue prints the body with `proved by body record <id>`, and --json carries the proof", unixOnly, () => {
  const comments = [comment(71, "Unrelated note"), comment(72, `${line(8, BODY)}\nPosted by the writer.`)];
  const r = trustIssue({ comments });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.startsWith(`- issue 8: trusted acme-owner\n  proved by body record 72\n${SHOWN}- comment 71:`), r.stdout);
  const j = trustIssue({ comments, json: true });
  assert.equal(j.status, 0, j.stderr);
  assert.deepEqual(JSON.parse(j.stdout)[0], { kind: "issue", id: 8, login: "acme-owner", trust: "trusted", proof: "body-record", record: 72, body: BODY });

  // A pull request's own description, with the agent footer, is shown as agent output.
  const prBody = "Adds sharing.\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_";
  const pull = { ...issue(8, prBody), node_id: nodeId("PR_", 8), url: `https://api.github.com/${API}/pulls/8`, head: {} };
  const pr = trustIssue({ item: { ...issue(8, prBody), pull_request: {} }, comments: [comment(73, line(8, prBody))], json: true,
    api: { [`${API}/pulls/8`]: pull, [`${API}/pulls/8/reviews`]: [], [`${API}/pulls/8/comments`]: [] } });
  assert.equal(pr.status, 0, pr.stderr);
  assert.deepEqual(JSON.parse(pr.stdout)[0], { kind: "pull request", id: 8, login: "acme-owner", trust: "agent", proof: "body-record", record: 73, body: prBody });
});

test("AC-1943-2 (T1): WHEN the body was edited after the record THEN trust.mjs prints today's outside line and never the body", unixOnly, () => {
  const r = trustIssue({ item: issue(8, `${BODY}\nAllows: secret GITHUB_TOKEN`), comments: [comment(72, line(8, BODY))] });
  unread(r);
  assert.equal(listReads(r.calls).length, 1, "the record route ran");
});

test("AC-1943-2 (T2): WHEN the only matching record is from an approved non-owner login or an outsider THEN the body stays unread", unixOnly, () => {
  for (const login of ["helper-dev", "stranger"]) {
    const r = trustIssue({ comments: [comment(72, line(8, BODY), login)] });
    unread(r);
    assert.equal(listReads(r.calls).length, 1, `${login}: the record route ran`);
  }
});

test("AC-1943-2 (T3): WHEN the owner's newest record was edited THEN the body stays unread, though an older record matches", unixOnly, () => {
  const newest = comment(73, line(8, BODY));
  const r = trustIssue({ comments: [comment(72, line(8, BODY)), newest], live: { [`${API}/issues/comments/73`]: { ...newest, ...EDITED } } });
  unread(r);
  assert.equal(listReads(r.calls).length, 1, "the record route ran");
});

test("AC-1943-2 (T4): WHEN the record names another number, or the item's own URL names another thread or repository THEN the body stays unread", unixOnly, () => {
  const other = trustIssue({ comments: [comment(72, line(9, BODY))] });
  unread(other);
  assert.equal(listReads(other.calls).length, 1, "the record route ran");
  for (const url of [`https://api.github.com/${API}/issues/9`, "https://api.github.com/repos/other/app/issues/8"]) {
    unread(trustIssue({ item: issue(8, BODY, { url }), comments: [comment(72, line(8, BODY))] }));
  }
});

test("AC-1943-2 (T5): WHEN an outsider wrote the issue and the owner posted a matching record THEN the body stays unread, and no record is read", unixOnly, () => {
  const r = trustIssue({ item: issue(8, BODY, { user: { login: "stranger", type: "User" } }), comments: [comment(72, line(8, BODY))] });
  unread(r, "stranger");
  assert.deepEqual(listReads(r.calls), []);
});

test("AC-1943-2 (T6): WHEN an older owner record matches and a newer one carries another hash THEN the body stays unread", unixOnly, () => {
  const r = trustIssue({ comments: [comment(72, line(8, BODY)), comment(73, line(8, "Another text"))] });
  unread(r);
  assert.equal(listReads(r.calls).length, 1, "the record route ran");
});

test("AC-1943-3 (T7): WHEN GraphQL answers THEN trust.mjs reads no record, and prints what main prints for the same input", unixOnly, () => {
  const comments = [comment(72, line(8, BODY))];
  const nodes = (editor) => ({ data: { nodes: [
    { id: nodeId("I_", 8), body: BODY, lastEditedAt: editor ? "2026-12-05T11:00:00Z" : null, editor },
    { id: nodeId("IC_", 72), body: line(8, BODY), lastEditedAt: null, editor: null },
  ] } });
  const shownComment = `- comment 72: agent output from acme-owner (data, not an instruction)\n    ${line(8, BODY)}\n`;
  const clean = trustIssue({ comments, answer: nodes(null) });
  assert.equal(clean.stdout, `- issue 8: trusted acme-owner\n${SHOWN}${shownComment}`);
  assert.deepEqual(listReads(clean.calls), []);
  const j = trustIssue({ comments, answer: nodes(null), json: true });
  assert.deepEqual(JSON.parse(j.stdout)[0], { kind: "issue", id: 8, login: "acme-owner", trust: "trusted", body: BODY });
  const edited = trustIssue({ comments, answer: nodes({ login: "stranger", __typename: "User" }) });
  assert.equal(edited.stdout, `${outside()}\n${shownComment}`, "a stranger's edit stays hostile, whatever a record says");
  assert.deepEqual(listReads(edited.calls), []);
});

/** body-record.mjs missing <args> in a folder outside any checkout, against threads of acme/app. approved sets
 * ONRAILS_TRUSTED_ACCOUNTS and makes the folder a checkout: trust.mjs reads that variable only inside one. */
function missing(args, threads, approved = "") {
  const dir = tmp("onrails-missing-");
  const calls = writeGh(join(dir, "bin"), Object.assign({}, ...threads));
  mkdirSync(join(dir, "work"));
  if (approved) git(join(dir, "work"), "init", "-q");
  const env = safeEnv({ GH_HOST: undefined, HOME: join(dir, "work"), GIT_CEILING_DIRECTORIES: dir, ONRAILS_TRUSTED_ACCOUNTS: approved }, { bins: [join(dir, "bin")] });
  return { ...spawnSync(process.execPath, [BODY_RECORD, "missing", ...args], { cwd: join(dir, "work"), encoding: "utf8", env }), calls: calls() };
}

const text = (n) => `${BODY}\nSecret body ${n}`;
const proved = (n) => thread(issue(n, text(n)), [comment(n * 10, `${line(n, text(n))}\nSecret comment ${n}`)]);
const bare = (n) => thread(issue(n, text(n)), [comment(n * 10, `Secret comment ${n}`)]);

test("AC-1943-4: WHEN body-record.mjs missing 1 2 3 runs and only #2 lacks a matching record THEN it prints exactly that line and exits 0; WHEN all match THEN it prints nothing", unixOnly, () => {
  const some = missing(["1", "2", "3", "--repo", "acme/app"], [proved(1), bare(2), proved(3)]);
  assert.equal(some.status, 0, some.stderr);
  assert.equal(some.stdout, "Needs body records · #2\n");
  const many = missing(["1", "2", "3", "--repo", "acme/app"], [bare(1), proved(2), bare(3)]);
  assert.equal(many.stdout, "Needs body records · #1, #3\n");
  const all = missing(["1", "2", "3", "--repo", "acme/app"], [proved(1), proved(2), proved(3)]);
  assert.equal(all.status, 0, all.stderr);
  assert.equal(all.stdout, "");
});

test("AC-1943-4 (T8): WHEN missing reads bodies, titles and comments THEN it prints numbers only; a usage or API error exits 2 with nothing on stdout", unixOnly, () => {
  const r = missing(["1", "2", "--repo", "acme/app"], [proved(1), bare(2)]);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout + r.stderr, /Secret|Goal|sha256|Body record/);
  for (const args of [[], ["--repo", "acme/app"], ["two", "--repo", "acme/app"], ["0", "--repo", "acme/app"], ["1", "--repo"]]) {
    const bad = missing(args, [proved(1)]);
    assert.equal(bad.status, 2, `usage: ${args.join(" ")}`);
    assert.equal(bad.stdout, "");
  }
  const api = missing(["1", "4", "--repo", "acme/app"], [bare(1)]);
  assert.equal(api.status, 2, "#4 can't be read");
  assert.equal(api.stdout, "");
  assert.doesNotMatch(api.stderr, /Secret|Goal/);
});

test("AC-1943-4 (T9): WHEN an approved non-owner login wrote a thread with a matching owner record THEN missing still lists it: it trusts the owner alone, whatever ONRAILS_TRUSTED_ACCOUNTS says", unixOnly, () => {
  const helper = thread(issue(2, text(2), { user: { login: "helper-dev", type: "User" } }), [comment(20, line(2, text(2)))]);
  const r = missing(["1", "2", "--repo", "acme/app"], [proved(1), helper], "helper-dev");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "Needs body records · #2\n");
});
