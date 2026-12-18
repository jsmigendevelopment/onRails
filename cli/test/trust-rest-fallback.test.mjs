// #1597: where GitHub refuses GraphQL with HTTP 403 (a cloud session), fetchEdits proves an issue comment or a pull
// request review comment unedited over a live REST read, and nothing else. Every doubt keeps the hostile verdict.
// A fake gh answers: GraphQL refuses (or fails another way), REST answers from a table. Logins and links are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { fake, put, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { decodeCommentId } from "../../.agents/skills/ask/scripts/trust-live.mjs";
import { guardCheckout, onMain } from "./full-row-fakes.mjs";
import { git, repo, run } from "./trust-fixtures.mjs";

const REPO_ID = 4242;
const OTHER_REPO_ID = 4343;
const SHA = "c".repeat(40);
const API = "repos/acme/app";
const OWNER = { login: "acme-owner", type: "User" };
const POSTED = { created_at: "2026-12-05T10:00:00Z", updated_at: "2026-12-05T10:00:00Z" };
const EDITED = { created_at: "2026-12-05T10:00:00Z", updated_at: "2026-12-05T10:05:00Z" };

// A node ID the way GitHub writes one: prefix, then base64url msgpack [0, uint32 repoId, uint64 databaseId].
function nodeId(prefix, databaseId, repoId = REPO_ID) {
  const bytes = Buffer.alloc(16);
  bytes[0] = 0x93;
  bytes[1] = 0x00;
  bytes[2] = 0xce;
  bytes.writeUInt32BE(repoId, 3);
  bytes[7] = 0xcf;
  bytes.writeBigUInt64BE(BigInt(databaseId), 8);
  return prefix + bytes.toString("base64url");
}

const REFUSAL = JSON.stringify({ message: "GraphQL is not available here", documentation_url: "https://docs.example/graphql" });
// What `gh api --include graphql` prints for each way GraphQL can fail. gh exits 1 on every one but `answered`: the plain
// call failed, then the probe got a 200, so the two disagree.
const PROBES = {
  answered: `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n${JSON.stringify({ data: { nodes: [] } })}`,
  refused: `HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\n\r\n${REFUSAL}`,
  rateLimited: `HTTP/1.1 403 Forbidden\r\nX-Ratelimit-Remaining: 0\r\nContent-Type: application/json\r\n\r\n${REFUSAL}`,
  retryAfter: `HTTP/1.1 403 Forbidden\r\nRetry-After: 60\r\n\r\n${REFUSAL}`,
  serverError: "HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/html\r\n\r\n<html>bad gateway</html>",
  timeout: "",
};

// The fake gh: GraphQL fails with `graphql` (a PROBES key), REST answers by path from `api` like helpers' fake, and
// every call is logged as a JSON argv line. `--jq` handles the three forms the trust scripts use.
const FAKE = `#!/usr/bin/env node
const fs = require("fs");
const argv = process.argv.slice(2);
const host = argv.indexOf("--hostname");
if (host >= 0) argv.splice(host, 2);
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(argv) + "\\n");
const cfg = JSON.parse(fs.readFileSync(require("path").join(__dirname, "..", "gh-cfg.json"), "utf8"));
if (argv.includes("graphql")) {
  const probe = argv.includes("--include");
  process.stdout.write(probe ? cfg.probe : cfg.body);
  process.exit(probe && cfg.probe.startsWith("HTTP/1.1 200") ? 0 : 1);
}
const valued = ["--jq", "--input"];
const paths = argv.filter((a, i) => a !== "api" && !a.startsWith("--") && !valued.includes(argv[i - 1]));
const path = paths.at(-1);
if (!(path in cfg.api) || cfg.api[path] === null) { process.stderr.write("gh: Not Found (HTTP 404)\\n"); process.exit(1); }
const answer = cfg.api[path];
const jq = argv.includes("--jq") ? argv[argv.indexOf("--jq") + 1] : null;
if (jq === ".owner.login") process.stdout.write(answer.owner.login + "\\n");
else if (jq === ".id") process.stdout.write(answer.id + "\\n");
else if (jq === ".[]") process.stdout.write(answer.map((item) => JSON.stringify(item)).join("\\n"));
else process.stdout.write(JSON.stringify(argv.includes("--slurp") ? [answer] : answer));
`;

/** Writes the fake gh into bin and returns its env and call log. */
function fakeGh(bin, api, graphql = "refused", env = {}) {
  fake(bin, "gh", FAKE);
  const cfg = join(dirname(bin), "gh-cfg.json");
  const log = join(dirname(bin), "gh-calls.log");
  writeFileSync(cfg, JSON.stringify({ api, probe: PROBES[graphql], body: graphql === "timeout" ? "" : REFUSAL }));
  return { env: { FAKE_LOG: log, ...env }, calls: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []) };
}

const restReads = (calls) => calls.filter((argv) => argv.length === 2 && /\/(issues|pulls)\/comments\/\d+$/.test(argv[1])).map((argv) => argv[1]);
const repoIdReads = (calls) => calls.filter((argv) => argv.includes(".id"));
const withOrigin = repo((work) => git(work, "remote", "add", "origin", "https://github.com/acme/app.git"));

// An issue comment by `login` with REST's fields; `record` is what the live single read returns (null: 404).
const issueComment = (id, login, body, more = {}) => ({ id, node_id: nodeId("IC_", id), user: { login, type: "User" }, body, ...POSTED, ...more });

/** trust.mjs --issue on issue 8 (or pull request 8) of acme/app, run in a checkout whose origin is acme/app. */
function trustIssue({ comments = [], reviewComments, records = {}, graphql = "refused", pull = false, reviews = [], postBody = "Owner post" } = {}) {
  let gh;
  const post = { number: 8, node_id: pull ? "PR_kwDOAAAQks4AAAAI" : "I_kwDOAAAQks4AAAAI", user: OWNER, body: postBody, ...POSTED };
  const api = {
    [API]: { id: REPO_ID, owner: { login: "acme-owner" } },
    [`${API}/issues/8`]: pull ? { ...post, node_id: "I_kwDOAAAQks4AAAAI", pull_request: {} } : post,
    [`${API}/issues/8/comments`]: comments,
    ...(pull ? { [`${API}/pulls/8`]: { ...post, head: {} }, [`${API}/pulls/8/reviews`]: reviews, [`${API}/pulls/8/comments`]: reviewComments ?? [] } : {}),
    ...Object.fromEntries(comments.map((c) => [`${API}/issues/comments/${c.id}`, c])),
    ...Object.fromEntries((reviewComments ?? []).map((c) => [`${API}/pulls/comments/${c.id}`, c])),
    ...records,
  };
  // run() calls gh() before it builds the child's env from this object, so the fake's settings reach the child.
  const env = { ONRAILS_TRUSTED_ACCOUNTS: "helper-dev" };
  const out = run({}, ["--issue", "8", "--repo", "acme/app", "--json"], {
    gh: (bin) => { gh = fakeGh(bin, api, graphql); Object.assign(env, gh.env); },
    setup: withOrigin,
    env,
  });
  return { ...out, items: out.status === 0 ? JSON.parse(out.stdout) : [], calls: gh.calls() };
}

const verdict = (items, kind, id) => items.find((i) => i.kind === kind && String(i.id) === String(id))?.trust;
// An unedited owner comment in the same run: proved over REST, it shows the fallback ran, so a hostile verdict beside it
// comes from the refusal under test, not from a fallback that never started.
const CONTROL = () => issueComment(70, "acme-owner", "Control comment");
// The owner's login is shared with agents, so the proved control comment is agent output (#2095), not hostile.
const fellBack = (r) => assert.equal(verdict(r.items, "comment", 70), "agent", "the control comment is proved over REST");

test("AC-1597-1: WHEN GraphQL returns 403 and a trusted, unedited issue comment is read THEN trust.mjs --issue shows its text", unixOnly, () => {
  const r = trustIssue({ comments: [issueComment(71, "helper-dev", "Looks good to me")] });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(verdict(r.items, "comment", 71), "trusted");
  assert.equal(r.items.find((i) => i.id === 71).body, "Looks good to me");
  assert.deepEqual(restReads(r.calls), [`${API}/issues/comments/71`], "one REST read for the one comment it proves");
  const inline = { id: 81, node_id: nodeId("PRRC_", 81), user: OWNER, body: "Inline note", ...POSTED };
  const pr = trustIssue({ pull: true, reviewComments: [inline] });
  assert.equal(pr.status, 0, pr.stderr);
  assert.equal(pr.items.find((i) => i.id === 81)?.trust, "agent", "a pull request review comment is proved too (owner login: agent output, #2095)");
  assert.ok(restReads(pr.calls).includes(`${API}/pulls/comments/81`));
});

test("AC-1597-2: WHEN GraphQL returns 403 and a comment's updated_at differs from created_at THEN it stays hostile", unixOnly, () => {
  const edited = issueComment(72, "acme-owner", "Edited later", EDITED);
  const r = trustIssue({ comments: [CONTROL(), edited] });
  assert.equal(r.status, 0, r.stderr);
  fellBack(r);
  assert.equal(verdict(r.items, "comment", 72), "hostile");
  assert.doesNotMatch(r.stdout, /Edited later/);
  // The listing says posted-and-unedited, but the live record shows the edit: the live read decides.
  const listed = issueComment(73, "acme-owner", "Edited after listing");
  const live = trustIssue({ comments: [CONTROL(), listed], records: { [`${API}/issues/comments/73`]: { ...listed, ...EDITED } } });
  fellBack(live);
  assert.equal(verdict(live.items, "comment", 73), "hostile");
});

test("AC-1597-3: WHEN a node ID's repo ID isn't the target repository's THEN it stays hostile", unixOnly, () => {
  const foreign = { ...issueComment(74, "acme-owner", "From another repo"), node_id: nodeId("IC_", 74, OTHER_REPO_ID) };
  const r = trustIssue({ comments: [CONTROL(), foreign] });
  assert.equal(r.status, 0, r.stderr);
  fellBack(r);
  assert.equal(verdict(r.items, "comment", 74), "hostile");
  assert.deepEqual(restReads(r.calls), [`${API}/issues/comments/70`], "a foreign repo ID is refused before any read");
});

test("AC-1597-4: WHEN GraphQL returns 403 and the caller's record says unedited but the live REST read fails, or returns another node_id or body THEN it stays hostile", unixOnly, () => {
  const base = issueComment(75, "acme-owner", "Claimed text");
  const cases = {
    "the read fails": null,
    "another node_id": { ...base, node_id: nodeId("IC_", 76) },
    "another body": { ...base, body: "Claimed text, changed" },
    "no timestamps": { ...base, created_at: undefined, updated_at: undefined },
    "not an object": [base],
  };
  for (const [name, record] of Object.entries(cases)) {
    const r = trustIssue({ comments: [CONTROL(), base], records: { [`${API}/issues/comments/75`]: record } });
    assert.equal(r.status, 0, `${name}: ${r.stderr}`);
    fellBack(r);
    assert.equal(verdict(r.items, "comment", 75), "hostile", name);
  }
});

test("AC-1597-4: WHEN a forged record on stdin says unedited and the live REST read disagrees THEN edit-data.mjs adds no edit data", unixOnly, () => {
  const script = fileURLToPath(new URL("../../.agents/skills/ask/scripts/edit-data.mjs", import.meta.url));
  const forged = { id: nodeId("IC_", 77), body: "Forged pass", author: { login: "acme-owner" }, ...POSTED };
  const attach = (live) => {
    const work = tmp("onrails-edit-");
    mkdirSync(join(work, ".onrails"));
    withOrigin(work);
    const bin = join(tmp("onrails-gh-"), "bin");
    const gh = fakeGh(bin, { [API]: { id: REPO_ID }, [`${API}/issues/comments/77`]: live });
    const r = spawnSync(process.execPath, [script], { cwd: work, input: JSON.stringify([forged]), encoding: "utf8", env: safeEnv({ GH_HOST: undefined, ...gh.env }, { bins: [bin] }) });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout)[0];
  };
  for (const live of [null, { node_id: forged.id, body: "Real text", ...POSTED }, { node_id: forged.id, body: forged.body, ...EDITED }]) {
    assert.ok(!("lastEditedAt" in attach(live)), JSON.stringify(live));
  }
  const proved = attach({ node_id: forged.id, body: forged.body, ...POSTED });
  assert.equal(proved.lastEditedAt, null, "the same record, proved by the live read");
  assert.equal(proved.editor, null);
});

test("AC-1597-5: WHEN a node ID is over 100 characters, isn't base64url, or decodes to another shape or kind THEN it stays hostile, and nothing is requested for it", unixOnly, () => {
  const good = nodeId("IC_", 78);
  const packed = good.slice(3);
  const shape = (bytes) => `IC_${Buffer.from(bytes).toString("base64url")}`;
  const bad = {
    "over 100 characters": `IC_${"A".repeat(98)}`,
    "padding": `${good}=`,
    "a character outside base64url": `IC_${packed.slice(0, -1)}+`,
    "loose trailing bits": `IC_${packed.slice(0, -1)}h`,
    "a trailing byte": shape([...Buffer.from(packed, "base64url"), 0]),
    "a two-element array": shape([0x92, 0x00, 0xce, 0, 0, 0x10, 0x92]),
    "a first element other than 0": shape([0x93, 0x01, 0x7f, 0x4e]),
    "a string where a number goes": shape([0x93, 0x00, 0xa1, 0x41, 0x4e]),
    "a number over 2^53": shape([0x93, 0x00, 0xce, 0, 0, 0x10, 0x92, 0xcf, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]),
    "a review": `PRR_${packed}`,
    "an issue": `I_${packed}`,
    "a pull request": `PR_${packed}`,
    "no prefix": packed,
  };
  for (const [name, id] of Object.entries(bad)) assert.equal(decodeCommentId(id), null, name);
  assert.deepEqual(decodeCommentId(good), { kind: "IC_", repoId: REPO_ID, databaseId: 78 });
  const comments = Object.values(bad).map((id, i) => ({ ...issueComment(100 + i, "acme-owner", `Body ${i}`), node_id: id }));
  const r = trustIssue({ comments: [CONTROL(), ...comments] });
  assert.equal(r.status, 0, r.stderr);
  fellBack(r);
  for (const c of comments) assert.equal(verdict(r.items, "comment", c.id), "hostile", c.node_id);
  assert.deepEqual(restReads(r.calls), [`${API}/issues/comments/70`], "nothing is requested for a refused node ID");
});

test("AC-1597-6: WHEN GraphQL fails with anything but a 403 refusal THEN no REST fallback runs", unixOnly, () => {
  for (const graphql of ["answered", "rateLimited", "retryAfter", "serverError", "timeout"]) {
    const r = trustIssue({ comments: [issueComment(79, "acme-owner", "Unedited")], graphql });
    assert.equal(r.status, 0, `${graphql}: ${r.stderr}`);
    assert.equal(verdict(r.items, "comment", 79), "hostile", graphql);
    assert.deepEqual(restReads(r.calls), [], graphql);
    assert.deepEqual(repoIdReads(r.calls), [], graphql);
    assert.ok(r.calls.some((argv) => argv.includes("--include") && argv.includes("graphql")), `${graphql}: the failure was checked for a refusal`);
  }
});

test("AC-1597-7: WHEN GraphQL returns 403 THEN an issue body, a pull request body and a review stay hostile", unixOnly, () => {
  const issue = trustIssue({ comments: [CONTROL()], postBody: "Owner's issue body" });
  assert.equal(issue.status, 0, issue.stderr);
  fellBack(issue);
  assert.equal(verdict(issue.items, "issue", 8), "hostile");
  const review = { id: 91, node_id: nodeId("PRR_", 91), user: OWNER, body: "Review body", submitted_at: POSTED.created_at };
  const pr = trustIssue({ comments: [CONTROL()], pull: true, postBody: "Owner's PR body", reviews: [review], records: { [`${API}/pulls/8/reviews/91`]: review } });
  assert.equal(pr.status, 0, pr.stderr);
  fellBack(pr);
  assert.equal(verdict(pr.items, "pull request", 8), "hostile");
  assert.equal(verdict(pr.items, "review", 91), "hostile");
  assert.doesNotMatch(pr.stdout, /Owner's PR body|Review body/);
  assert.deepEqual(restReads(pr.calls), [`${API}/issues/comments/70`]);
});

/** A coordinate script (own-branch or agent-files) against the fake gh, run in a checkout whose origin is acme/app. */
function coordinate(name, args, api, stack) {
  const cwd = tmp("onrails-cloud-");
  mkdirSync(join(cwd, ".onrails"));
  withOrigin(cwd);
  if (stack) put(cwd, "docs/stack.md", stack);
  const guard = stack ? guardCheckout() : null;
  const bin = join(tmp("onrails-gh-"), "bin");
  const gh = fakeGh(bin, {
    ...(guard && onMain(API, guard.sha)),
    [API]: { id: REPO_ID, owner: { login: "owner" }, default_branch: "main" },
    [`${API}/collaborators/owner/permission`]: { permission: "admin" },
    ...api,
  });
  const script = guard ? join(dirname(guard.script), `${name}.mjs`) : fileURLToPath(new URL(`../../.agents/skills/coordinate/scripts/${name}.mjs`, import.meta.url));
  const env = safeEnv({ HOME: cwd, USERPROFILE: cwd, ONRAILS_TRUSTED_ACCOUNTS: "", REPO: "acme/app", GH_HOST: undefined, ...gh.env }, { bins: [bin] });
  return { ...spawnSync(process.execPath, [script, ...args], { cwd, env, encoding: "utf8" }), calls: gh.calls() };
}

const USER = { login: "owner", id: 1, type: "User" };
const FULL = "- **Level:** full\n";
const record = (id, body, times = POSTED) => ({ id, node_id: nodeId("IC_", id), user: USER, body, ...times });

test("AC-1597-8: WHEN GraphQL returns 403 and a claim comment is unedited THEN own-branch.mjs accepts it, and it still refuses an edited one", unixOnly, () => {
  const check = (times) => {
    const claim = record(61, "Claimed by the loop at 10:00 UTC · branch feat/5-work", times);
    return coordinate("own-branch", ["7", "--repo", "acme/app"], {
      [`${API}/pulls/7`]: { number: 7, commits: 1, user: USER, head: { ref: "feat/5-work", sha: SHA, repo: { full_name: "acme/app" } }, editor: null, lastEditedAt: null },
      [`${API}/pulls/7/commits`]: [{ sha: SHA, author: USER, committer: USER, commit: { verification: { verified: false } } }],
      [`${API}/issues/5/comments`]: [claim],
      [`${API}/issues/comments/61`]: claim,
    });
  };
  const accepted = check(POSTED);
  assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
  assert.match(accepted.stdout, new RegExp(`^${SHA}: feat/5-work is this loop's branch for #5`));
  const refused = check(EDITED);
  assert.equal(refused.status, 1, refused.stdout + refused.stderr);
  assert.equal(refused.stdout, "");
  assert.match(refused.stderr, /can't verify an edited claim on #5\. Route tried: GraphQL refused with HTTP 403, then REST/);
});

test("AC-1597-9: WHEN GraphQL returns 403 and a verdict comment is unedited THEN agent-files.mjs gate reads it, and it still refuses an edited one", unixOnly, () => {
  const check = (times) => {
    const pass = record(62, `Weakening review: pass @ ${SHA}`, times);
    return coordinate("agent-files", ["gate", "7", "--repo", "acme/app", "--head", SHA], {
      [`${API}/pulls/7`]: { head: { sha: SHA }, changed_files: 1 },
      [`${API}/pulls/7/files`]: [{ filename: "AGENTS.md" }],
      [`${API}/issues/7/labels`]: [],
      [`${API}/issues/7/comments`]: [pass],
      [`${API}/issues/comments/62`]: pass,
      // gate reads the level from the default branch's docs/stack.md, as the contents API serves it.
      [`${API}/contents/docs/stack.md`]: { content: Buffer.from(FULL).toString("base64") },
    }, FULL);
  };
  const read = check(POSTED);
  assert.equal(read.status, 0, read.stdout + read.stderr);
  const refused = check(EDITED);
  assert.equal(refused.status, 1, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /Can't verify an edited verdict at c+ from owner\. Route tried: GraphQL refused with HTTP 403, then REST/);
});
