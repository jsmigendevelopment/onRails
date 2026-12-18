// #2056: trust.mjs, own-branch.mjs and pr-rules.mjs where GitHub refuses GraphQL. The refusal is the form a Claude Code
// cloud seat gave on 2026-12-14 (a bare 403 from the session's proxy), and the scripts run from a checkout whose origin is
// not the repository they are told to read: a local git proxy URL, as cloud seats use, or another repository. A rate
// limit, a 5xx or a cut connection still takes no REST route, and a check that can't decide says so and names a
// fallback. A fake gh answers: GraphQL fails with a probe from the tables below, REST answers by path. Names are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { fake, put, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { SCRIPTS, checkout, git as fixtureGit, patchedFile } from "./pr-rules-fakes.mjs";
import { git, repo, run } from "./trust-fixtures.mjs";
import { failedRoute } from "../../.agents/skills/ask/scripts/trust-live.mjs";

const REPO_ID = 4242;
const API = "repos/acme/app";
const SHA = "c".repeat(40);
const POSTED = { created_at: "2026-12-05T10:00:00Z", updated_at: "2026-12-05T10:00:00Z" };
const EDITED = { created_at: "2026-12-05T10:00:00Z", updated_at: "2026-12-05T10:05:00Z" };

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

// The cloud seat's refusal, as `gh api --include graphql` printed it: a status line, two headers, then this message.
const SEAT = JSON.stringify({ message: "GitHub GraphQL is not available from Claude Code sessions; use the REST API (gh api repos/{owner}/{repo}/...)." });
const REFUSALS = {
  "the cloud seat's 403": `HTTP/1.1 403 Forbidden\r\nContent-Length: ${SEAT.length}\r\nContent-Type: application/json; charset=utf-8\r\n\r\n${SEAT}`,
  "an HTTP/2 403": `HTTP/2.0 403 Forbidden\r\ncontent-type: application/json\r\n\r\n${SEAT}`,
  "GitHub's 403 with quota left": `HTTP/1.1 403 Forbidden\r\nX-Ratelimit-Limit: 5000\r\nX-Ratelimit-Remaining: 4999\r\n\r\n{"message":"Resource not accessible by integration"}`,
};
// Each failure that is no refusal, and the reason a script must print for it. The rate limits carry the seat's message.
const FAILURES = {
  "a rate limit": [`HTTP/1.1 403 Forbidden\r\nX-Ratelimit-Remaining: 0\r\nContent-Type: application/json\r\n\r\n${SEAT}`, /HTTP 403 with a rate limit/],
  "a second rate-limit header": [`HTTP/1.1 403 Forbidden\r\nX-Ratelimit-Remaining: 12\r\nX-Ratelimit-Remaining: 0\r\n\r\n${SEAT}`, /HTTP 403 with a rate limit/],
  "a retry-after": [`HTTP/1.1 403 Forbidden\r\nRetry-After: 60\r\n\r\n${SEAT}`, /HTTP 403 with a rate limit/],
  "a 429": ["HTTP/1.1 429 Too Many Requests\r\nRetry-After: 60\r\n\r\n{}", /HTTP 429 with a rate limit/],
  "a 5xx": ["HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/html\r\n\r\n<html>bad gateway</html>", /HTTP 502, a server error/],
  "a cut connection": ["", /no HTTP status/],
};
const ORIGINS = {
  "a local git proxy": "http://local_proxy@127.0.0.1:45678/git/acme/app",
  "another repository": "https://github.com/acme/kit.git",
  "the repository itself": "https://github.com/acme/app.git",
};
const FALLBACK = /Fallback: run it on a trusted runner where GraphQL answers/;

// GraphQL fails with cfg.probe; REST answers by path (a query string included), null or a missing path is a 404.
const FAKE = `#!/usr/bin/env node
const fs = require("fs");
const argv = process.argv.slice(2);
const host = argv.indexOf("--hostname");
if (host >= 0) argv.splice(host, 2);
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(argv) + "\\n");
const cfg = JSON.parse(fs.readFileSync(require("path").join(__dirname, "..", "gh-cfg.json"), "utf8"));
if (argv.includes("graphql")) { if (argv.includes("--include")) process.stdout.write(cfg.probe); process.exit(1); }
const valued = ["--jq", "--input", "-H"];
const path = argv.filter((a, i) => a !== "api" && !a.startsWith("--") && !valued.includes(argv[i - 1]) && a !== "-H").at(-1);
if (!(path in cfg.api) || cfg.api[path] === null) { process.stderr.write("gh: Not Found (HTTP 404)\\n"); process.exit(1); }
const answer = cfg.api[path];
const jq = argv.includes("--jq") ? argv[argv.indexOf("--jq") + 1] : null;
if (jq === ".owner.login") process.stdout.write(answer.owner.login + "\\n");
else if (jq === ".id") process.stdout.write(answer.id + "\\n");
else if (jq === ".[]") process.stdout.write(answer.map((item) => JSON.stringify(item)).join("\\n"));
else process.stdout.write(JSON.stringify(argv.includes("--slurp") ? [answer] : answer));
`;

/** A fake gh in bin, answering `api` and failing GraphQL with `probe`: { env, calls() }. */
function fakeGh(bin, api, probe) {
  fake(bin, "gh", FAKE);
  const cfg = join(bin, "..", "gh-cfg.json");
  const log = join(bin, "..", "gh-calls.log");
  writeFileSync(cfg, JSON.stringify({ api: { "repos/acme/kit": { id: 4343, owner: { login: "owner" } }, ...api }, probe }));
  return { env: { FAKE_LOG: log }, calls: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []) };
}

const restReads = (calls) => calls.filter((argv) => argv.length === 2 && /\/(issues|pulls)\/comments\/\d+$/.test(argv[1]));
const USER = { login: "owner", id: 1, type: "User" };
const record = (id, body, times = POSTED) => ({ id, node_id: nodeId("IC_", id), user: USER, body, ...times });

/** trust.mjs --issue 8 --repo acme/app, run in a checkout whose origin is `origin`. */
function trustRun(probe, origin, comments) {
  let gh;
  const post = { number: 8, node_id: "I_kwDOAAAQks4AAAAI", user: USER, body: "Owner post", ...POSTED };
  const api = { [API]: { id: REPO_ID, owner: { login: "owner" } }, [`${API}/issues/8`]: post, [`${API}/issues/8/comments`]: comments,
    ...Object.fromEntries(comments.map((c) => [`${API}/issues/comments/${c.id}`, c])) };
  const env = { ONRAILS_TRUSTED_ACCOUNTS: "" };
  const out = run({}, ["--issue", "8", "--repo", "acme/app", "--json"], {
    gh: (bin) => { gh = fakeGh(bin, api, probe); Object.assign(env, gh.env); },
    setup: repo((work) => git(work, "remote", "add", "origin", origin)),
    env,
  });
  const items = out.status === 0 ? JSON.parse(out.stdout) : [];
  const verdict = (id) => items.find((i) => i.kind === "comment" && i.id === id)?.trust;
  return { ...out, verdict, calls: gh.calls() };
}

/** own-branch.mjs 7 --repo acme/app for a claim on #5 posted at `times`, run in a checkout whose origin is `origin`. */
function ownBranch(probe, origin, times = POSTED) {
  const cwd = tmp("onrails-2056-");
  mkdirSync(join(cwd, ".onrails"));
  git(cwd, "init", "-q");
  git(cwd, "remote", "add", "origin", origin);
  const bin = join(tmp("onrails-gh-"), "bin");
  const claim = record(61, "Claimed by the loop at 10:00 UTC · branch feat/5-work", times);
  const gh = fakeGh(bin, {
    [API]: { id: REPO_ID, owner: { login: "owner" }, default_branch: "main" },
    [`${API}/collaborators/owner/permission`]: { permission: "admin" },
    [`${API}/pulls/7`]: { number: 7, commits: 1, user: USER, head: { ref: "feat/5-work", sha: SHA, repo: { full_name: "acme/app" } } },
    [`${API}/pulls/7/commits`]: [{ sha: SHA, author: USER, committer: USER, commit: { verification: { verified: false } } }],
    [`${API}/issues/5/comments`]: [claim],
    [`${API}/issues/comments/61`]: claim,
  }, probe);
  const script = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/own-branch.mjs", import.meta.url));
  const env = safeEnv({ HOME: cwd, USERPROFILE: cwd, ONRAILS_TRUSTED_ACCOUNTS: "", REPO: "acme/app", GH_HOST: undefined, ...gh.env }, { bins: [bin] });
  return { ...spawnSync(process.execPath, [script, "7", "--repo", "acme/app"], { cwd, env, encoding: "utf8" }), calls: gh.calls() };
}

const PR_BODY = "Adds sharing.\n\nCloses #5";
const recordFor = (n, text) => `Body record for #${n}: sha256 ${createHash("sha256").update(text, "utf8").digest("hex")}`;

/** pr-rules.mjs on pull request 9 (closing #5, its body proved by the owner's record), from main's checkout with `origin`. */
function prRules(probe, origin) {
  const dir = checkout();
  fixtureGit(dir, "remote", "add", "origin", origin);
  put(dir, "src/main.ts", "export const a = 1;\n");
  fixtureGit(dir, "add", "-A");
  fixtureGit(dir, "commit", "-qm", "app");
  const base = fixtureGit(dir, "rev-parse", "HEAD").trim();
  fixtureGit(dir, "commit", "-qm", "head", "--allow-empty");
  const head = fixtureGit(dir, "rev-parse", "HEAD").trim();
  const [filename, additions, deletions, , status, patch] = patchedFile("src/a.ts", [" const a = 1", "+const b = 2"]);
  const owner = { login: "owner", type: "User" };
  const pull = { number: 9, node_id: nodeId("PR_", 9), url: `https://api.github.com/${API}/pulls/9`, user: owner, body: PR_BODY, ...POSTED, labels: [],
    head: { ref: "feat/5-share", sha: head }, base: { sha: base }, changed_files: 1, additions: 1, deletions: 0 };
  const proof = { ...record(91, recordFor(9, PR_BODY)), user: owner };
  const bin = join(tmp("onrails-gh-"), "bin");
  const gh = fakeGh(bin, {
    [API]: { id: REPO_ID, owner: { login: "owner" } }, [`${API}/pulls/9`]: pull, [`${API}/pulls/9/files`]: [{ filename, additions, deletions, status, patch }],
    [`${API}/issues/9/comments?per_page=100&page=1`]: [proof], [`${API}/issues/comments/91`]: proof,
  }, probe);
  const env = safeEnv({ GH_HOST: undefined, ONRAILS_TRUSTED_ACCOUNTS: "", ...gh.env }, { bins: [bin] });
  return { ...spawnSync(process.execPath, [join(dir, SCRIPTS, "pr-rules.mjs"), "9", "--repo", "acme/app", "--head", head], { cwd: dir, encoding: "utf8", env }), calls: gh.calls() };
}

const CONTROL = record(70, "Owner note, never edited");
const LATER = record(72, "Owner note, edited later", EDITED);

test("AC-2056-1: WHEN GraphQL is refused in the cloud seat's form, from any origin THEN trust.mjs proves the unedited comment over REST, as with a plain 403", unixOnly, () => {
  for (const [form, probe] of Object.entries(REFUSALS)) {
    for (const [where, origin] of Object.entries(ORIGINS)) {
      const r = trustRun(probe, origin, [CONTROL, LATER]);
      const name = `${form}, ${where}`;
      assert.equal(r.status, 0, `${name}: ${r.stderr}`);
      assert.equal(r.verdict(70), "agent", name); // shown, as the shared owner login's agent output (#2095)
      assert.equal(r.verdict(72), "hostile", `${name}: REST proves only an unedited comment`);
      assert.deepEqual(restReads(r.calls).map((argv) => argv[1]), [`${API}/issues/comments/70`, `${API}/issues/comments/72`], name);
    }
  }
});

test("AC-2056-1: WHEN GraphQL is refused in the cloud seat's form, from any origin THEN own-branch.mjs accepts an unedited claim and still refuses an edited one", unixOnly, () => {
  for (const [form, probe] of Object.entries(REFUSALS)) {
    for (const [where, origin] of Object.entries(ORIGINS)) {
      const name = `${form}, ${where}`;
      const accepted = ownBranch(probe, origin);
      assert.equal(accepted.status, 0, `${name}: ${accepted.stdout}${accepted.stderr}`);
      assert.match(accepted.stdout, new RegExp(`^${SHA}: feat/5-work is this loop's branch for #5`), name);
      const refused = ownBranch(probe, origin, EDITED);
      assert.equal(refused.status, 1, `${name}: ${refused.stdout}${refused.stderr}`);
      assert.match(refused.stderr, /can't verify an edited claim on #5\. Route tried: GraphQL refused with HTTP 403, then REST/, name);
    }
  }
});

test("AC-2056-1: WHEN GraphQL is refused in the cloud seat's form, from a local git proxy origin THEN pr-rules.mjs reads the recorded description", unixOnly, () => {
  const r = prRules(REFUSALS["the cloud seat's 403"], ORIGINS["a local git proxy"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^#9 @ [0-9a-f]{40}: closes #5 from feat\/5-share/m);
});

test("AC-2056-2: WHEN GraphQL fails with a rate limit, a 5xx or a cut connection THEN no REST route runs, and own-branch.mjs and pr-rules.mjs exit non-zero with the reason", unixOnly, () => {
  for (const [failure, [probe, reason]] of Object.entries(FAILURES)) {
    const own = ownBranch(probe, ORIGINS["the repository itself"]);
    assert.equal(own.status, 1, `${failure}: ${own.stdout}${own.stderr}`);
    assert.match(own.stderr, reason, failure);
    assert.match(own.stderr, /so no REST fallback ran/, failure);
    assert.deepEqual(restReads(own.calls), [], failure);
    const rules = prRules(probe, ORIGINS["the repository itself"]);
    assert.equal(rules.status, 1, `${failure}: ${rules.stdout}${rules.stderr}`);
    assert.match(rules.stderr, reason, failure);
    assert.deepEqual(restReads(rules.calls), [], failure);
  }
});

test("AC-2056-2: WHEN GraphQL fails with a rate limit, a 5xx or a cut connection THEN trust.mjs keeps every comment hostile and says why", unixOnly, () => {
  for (const [failure, [probe, reason]] of Object.entries(FAILURES)) {
    const r = trustRun(probe, ORIGINS["the repository itself"], [CONTROL]);
    assert.equal(r.status, 0, `${failure}: ${r.stderr}`);
    assert.equal(r.verdict(70), "hostile", failure);
    assert.match(r.stderr, reason, failure);
    assert.deepEqual(restReads(r.calls), [], failure);
  }
});

test("AC-2056-3: WHEN a script can't decide THEN its output names the check that didn't decide and the fallback", unixOnly, () => {
  const [probe] = FAILURES["a rate limit"];
  const own = ownBranch(probe, ORIGINS["the repository itself"]);
  assert.match(own.stderr, /^Not decided: own-branch's claim check on #5, because GraphQL answered HTTP 403 with a rate limit, so no REST fallback ran\. /m);
  assert.match(own.stderr, FALLBACK);
  const rules = prRules(probe, ORIGINS["the repository itself"]);
  assert.match(rules.stderr, /Not decided: pr-rules' description check on #9, because GraphQL answered HTTP 403 with a rate limit/);
  assert.match(rules.stderr, FALLBACK);
  const trust = trustRun(probe, ORIGINS["the repository itself"], [CONTROL]);
  // The issue's own post and the comment: both by the owner, neither checked.
  assert.match(trust.stderr, /^Not decided: trust's edit check for 2 posts by trusted logins \(shown hostile\), because GraphQL answered HTTP 403 with a rate limit/m);
  assert.match(trust.stderr, FALLBACK);
  // An edited claim on the REST route is undecided too: REST can't say who edited it.
  const edited = ownBranch(REFUSALS["the cloud seat's 403"], ORIGINS["a local git proxy"], EDITED);
  assert.match(edited.stderr, /^Not decided: own-branch's claim check on #5, because GraphQL refused with HTTP 403, then REST/m);
});

test("AC-2056-2: WHEN a rate limit, a 5xx or a cut connection is dressed up as a refusal THEN failedRoute never calls it refused", () => {
  const REFUSED = "GraphQL refused with HTTP 403";
  const dressed = {
    "a refusal's status line in a 502's body": "HTTP/1.1 502 Bad Gateway\r\n\r\nHTTP/1.1 403 Forbidden\r\n\r\n{}",
    "gh's error text with no status line": "gh: GitHub GraphQL is not available from Claude Code sessions (HTTP 403)",
    "a status code glued to its reason": "HTTP/1.1 403Forbidden\r\n\r\n{}",
    "a four-digit status code": "HTTP/1.1 4030 Forbidden\r\n\r\n{}",
    "no protocol": "403 Forbidden\r\n\r\n{}",
    "an upper-case retry-after": `HTTP/1.1 403 Forbidden\r\nRETRY-AFTER: 1\r\n\r\n${SEAT}`,
    "a rate-limit header with no space": `HTTP/1.1 403 Forbidden\r\nx-ratelimit-remaining:0\r\n\r\n${SEAT}`,
    "a 429 with quota left": "HTTP/1.1 429 Too Many Requests\r\nX-Ratelimit-Remaining: 4999\r\n\r\n{}",
  };
  for (const [name, out] of Object.entries(dressed)) assert.notEqual(failedRoute(out), REFUSED, name);
  for (const [name, out] of Object.entries(REFUSALS)) assert.equal(failedRoute(out), REFUSED, name);
});
