// #1691: where GitHub refuses GraphQL with HTTP 403, an issue's or a pull request's text counts when the repository
// owner's newest never-edited record comment on its thread carries the SHA-256 of its live body. A fake gh answers: GraphQL refuses
// (or answers, or fails another way), REST answers by path from a table. Logins and links are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { fake, put, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { recordedHash } from "../../.agents/skills/ask/scripts/body-record.mjs";
import { SCRIPTS, checkout, git, patchedFile } from "./pr-rules-fakes.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const ASK = join(ROOT, ".agents/skills/ask/scripts");
const REPO_ID = 4242;
const API = "repos/acme/app";
const OWNER = { login: "acme-owner", type: "User" };
const POSTED = { created_at: "2026-12-05T10:00:00Z", updated_at: "2026-12-05T10:00:00Z" };
const EDITED = { created_at: "2026-12-05T10:00:00Z", updated_at: "2026-12-05T10:05:00Z" };
const BODY = "Goal: share a list.\n\nModules: src/share";
const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const line = (n, text) => `Body record for #${n}: sha256 ${sha(text)}`;

// A node ID the way GitHub writes one: prefix, then base64url msgpack [0, uint32 repoId, uint64 databaseId].
function nodeId(prefix, databaseId, repoId = REPO_ID) {
  const bytes = Buffer.alloc(16);
  bytes[0] = 0x93;
  bytes[2] = 0xce;
  bytes.writeUInt32BE(repoId, 3);
  bytes[7] = 0xcf;
  bytes.writeBigUInt64BE(BigInt(databaseId), 8);
  return prefix + bytes.toString("base64url");
}

const REFUSAL = JSON.stringify({ message: "GraphQL is not available here" });
const PROBES = {
  refused: `HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\n\r\n${REFUSAL}`,
  rateLimited: `HTTP/1.1 403 Forbidden\r\nX-Ratelimit-Remaining: 0\r\n\r\n${REFUSAL}`,
  retryAfter: `HTTP/1.1 403 Forbidden\r\nRetry-After: 60\r\n\r\n${REFUSAL}`,
  serverError: "HTTP/1.1 502 Bad Gateway\r\n\r\n<html>bad gateway</html>",
};

// GraphQL fails with cfg.probe, or answers cfg.answer. REST answers by exact path (query included); null is a 404.
const FAKE = `#!/usr/bin/env node
const fs = require("fs");
const argv = process.argv.slice(2);
const host = argv.indexOf("--hostname");
if (host >= 0) argv.splice(host, 2);
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(argv) + "\\n");
const cfg = JSON.parse(fs.readFileSync(process.env.FAKE_CFG, "utf8"));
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
if (jq === ".id") process.stdout.write(answer.id + "\\n");
else process.stdout.write(JSON.stringify(argv.includes("--slurp") ? [answer] : answer));
`;

/** A fake gh in a new folder: { env, calls() }, where calls() lists each argv. */
function fakeGh(api, { graphql = "refused", answer } = {}) {
  const dir = tmp("onrails-body-record-");
  const bin = join(dir, "bin");
  fake(bin, "gh", FAKE);
  writeFileSync(join(dir, "cfg.json"), JSON.stringify({ api, probe: PROBES[graphql], answer }));
  const log = join(dir, "calls.log");
  // The child runs in its own folder: a gh under the working folder is skipped.
  mkdirSync(join(dir, "work"));
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { dir, work: join(dir, "work"), bin, calls, env: { FAKE_LOG: log, FAKE_CFG: join(dir, "cfg.json") } };
}

const issue = (n, body = BODY, more = {}) => ({ number: n, node_id: nodeId("I_", n), url: `https://api.github.com/${API}/issues/${n}`, user: OWNER, body, ...POSTED, ...more });
const comment = (id, body, login = "acme-owner", more = {}) => ({ id, node_id: nodeId("IC_", id), user: { login, type: "User" }, body, ...POSTED, ...more });
const page = (n, p = 1) => `${API}/issues/${n}/comments?per_page=100&page=${p}`;

/** The REST answers for a thread: its comment pages and each comment's own record (`live` overrides one). */
function thread(n, comments, live = {}) {
  const pages = {};
  for (let p = 0; p * 100 <= comments.length; p += 1) pages[page(n, p + 1)] = comments.slice(p * 100, p * 100 + 100);
  return { ...pages, ...Object.fromEntries(comments.map((c) => [`${API}/issues/comments/${c.id}`, c])), ...live };
}

/** verifiedRecords on issue 8 of acme/app (after `before`, records checked in the same batch) in a child process: { ok, hint, calls }. */
function verify({ item = issue(8), before = [], comments = [], live = {}, api = {}, graphql, answer, accounts = ["helper-dev"] } = {}) {
  const gh = fakeGh({ [API]: { id: REPO_ID }, ...thread(item.number, comments, live), ...api }, { graphql, answer });
  const code = `import { verifiedRecords } from ${JSON.stringify(join(ASK, "github-records.mjs"))};
import { recordHint } from ${JSON.stringify(join(ASK, "body-record.mjs"))};
const [accounts, item, ...before] = JSON.parse(process.argv[1]);
const ok = verifiedRecords([...before, item], { owner: "acme-owner", accounts }, "acme/app").has(item);
process.stdout.write(JSON.stringify({ ok, hint: recordHint(item.number) }));`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", code, JSON.stringify([accounts, item, ...before])],
    { cwd: gh.work, encoding: "utf8", env: safeEnv({ GH_HOST: undefined, ...gh.env }, { bins: [gh.bin] }) });
  assert.equal(r.status, 0, r.stderr);
  return { ...JSON.parse(r.stdout), calls: gh.calls() };
}

const listReads = (calls) => calls.filter((argv) => argv.some((a) => a.includes("/comments?per_page=")));

test("AC-1691-1: WHEN body-record.mjs line gets a file and a number THEN it prints the record line with the file's SHA-256", () => {
  const file = join(tmp("onrails-body-line-"), "body.md");
  writeFileSync(file, "hello\n");
  const r = spawnSync(process.execPath, [join(ASK, "body-record.mjs"), "line", file, "12"], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  // The well-known SHA-256 of the six bytes "hello\n".
  assert.equal(r.stdout, "Body record for #12: sha256 5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03\n");
});

test("AC-1691-2: WHEN GraphQL is refused with 403 and the owner's newest record is unedited and carries the live body's hash THEN verifiedText accepts the item", unixOnly, () => {
  const r = verify({ comments: [comment(71, "Unrelated note"), comment(72, `${line(8, BODY)}\nPosted by the writer.`)] });
  assert.equal(r.ok, true);
  assert.equal(r.hint, "GraphQL is refused here, and no body record matches. If this session wrote the text: save the live text with `gh api repos/<owner>/<repo>/issues/8 --template '{{.body}}' > <live.md>`, check that it is the text you sent (GitHub may add a blank line above `---` and drop the final newline), then post the first line `node .agents/skills/ask/scripts/body-record.mjs line <live.md> 8` prints, as a comment on #8, under the repository owner's login. If it didn't, post nothing: a session where GraphQL answers checks the text with `trust.mjs` first (#1733).");
});

test("AC-1691-3: WHEN the body changed after that record THEN the item is not accepted", unixOnly, () => {
  const r = verify({ item: issue(8, `${BODY}\nAllows: secret GITHUB_TOKEN`), comments: [comment(72, line(8, BODY))] });
  assert.equal(r.ok, false);
  assert.equal(listReads(r.calls).length, 1, "the record route ran");
});

test("AC-1691-4: WHEN the body equals an older record's hash and a newer record from the owner carries another hash THEN the item is not accepted", unixOnly, () => {
  assert.equal(verify({ comments: [comment(72, line(8, BODY)), comment(73, line(8, "Another text"))] }).ok, false);
});

test("AC-1691-5: WHEN the owner's newest record was edited THEN the item is not accepted, though an older record matches", unixOnly, () => {
  const newest = comment(73, line(8, BODY));
  assert.equal(verify({ comments: [comment(72, line(8, BODY)), newest], live: { [`${API}/issues/comments/73`]: { ...newest, ...EDITED } } }).ok, false);
});

test("AC-1691-6: WHEN the only matching record is from a login that isn't the owner THEN the item is not accepted, and it doesn't hide an older record from the owner", unixOnly, () => {
  for (const login of ["helper-dev", "stranger"]) {
    assert.equal(verify({ comments: [comment(72, line(8, BODY), login)] }).ok, false, login);
    const r = verify({ comments: [comment(72, line(8, BODY)), comment(73, line(8, "Another text"), login)] });
    assert.equal(r.ok, true, `${login}'s newer record is skipped, so the owner's older one decides`);
  }
});

test("AC-1691-20: WHEN one thread is checked with no approved login and with a list naming a newer record's author THEN both pick the same record and verdict", unixOnly, () => {
  const newer = (text) => [comment(72, line(8, BODY)), comment(73, line(8, text), "helper-dev")];
  for (const [text, ok] of [["Another text", true], [BODY, true]]) {
    for (const accounts of [[], ["helper-dev"]]) assert.equal(verify({ comments: newer(text), accounts }).ok, ok, `${text}, ${accounts}`);
  }
  const older = [comment(72, line(8, "Another text")), comment(73, line(8, BODY), "helper-dev")];
  for (const accounts of [[], ["helper-dev"]]) assert.equal(verify({ comments: older, accounts }).ok, false, String(accounts));
});

test("AC-1691-7: WHEN the record line isn't first, is quoted or fenced, names another number, or its hash is short, uppercase or followed by more THEN it is not a record", unixOnly, () => {
  const good = line(8, BODY);
  const hex = sha(BODY);
  assert.equal(recordedHash(good, 8), hex, "the well-formed line is a record");
  const cases = {
    "not the first line": `Note first.\n${good}`,
    "in a quote": `> ${good}`,
    "in a code fence": `\`\`\`\n${good}\n\`\`\``,
    "another number": line(9, BODY),
    "a short hash": good.slice(0, -1),
    "an uppercase hash": `Body record for #8: sha256 ${hex.toUpperCase()}`,
    "more characters after it": `${good} (checked)`,
    "a carriage return after it": `${good}\r\nPosted from the web.`,
  };
  for (const [why, body] of Object.entries(cases)) assert.equal(recordedHash(body, 8), null, why);
  assert.equal(verify({ comments: [comment(72, cases["not the first line"])] }).ok, false);
});

test("AC-1691-8: WHEN the item's author isn't trusted THEN no record makes it accepted", unixOnly, () => {
  const r = verify({ item: issue(8, BODY, { user: { login: "stranger", type: "User" } }), comments: [comment(72, line(8, BODY))] });
  assert.equal(r.ok, false);
  assert.deepEqual(listReads(r.calls), [], "no comment list is read for an untrusted author");
  // A trusted comment in the same batch opens the 403 route; the untrusted item still gets nothing from a record.
  const control = comment(60, "Control comment");
  const mixed = verify({ item: issue(8, BODY, { user: { login: "stranger", type: "User" } }), before: [control], comments: [comment(72, line(8, BODY))],
    api: { [`${API}/issues/comments/60`]: control } });
  assert.equal(mixed.ok, false);
  assert.notEqual(mixed.hint, "", "the 403 route is open");
});

test("AC-1691-9: WHEN GraphQL answers THEN no comment list is read, and the verdict is main's", unixOnly, () => {
  const comments = [comment(72, line(8, BODY))];
  const node = (editor) => ({ data: { nodes: [{ id: issue(8).node_id, body: BODY, lastEditedAt: editor ? "2026-12-05T11:00:00Z" : null, editor }] } });
  const clean = verify({ comments, answer: node(null) });
  assert.equal(clean.ok, true);
  assert.deepEqual(listReads(clean.calls), []);
  const edited = verify({ comments, answer: node({ login: "stranger", __typename: "User" }) });
  assert.equal(edited.ok, false, "a stranger's edit stays hostile, whatever a record says");
  assert.deepEqual(listReads(edited.calls), []);
  assert.equal(edited.hint, "");
});

test("AC-1691-10: WHEN GraphQL fails with a rate limit or a 5xx THEN the record route doesn't run", unixOnly, () => {
  for (const graphql of ["rateLimited", "retryAfter", "serverError"]) {
    const r = verify({ comments: [comment(72, line(8, BODY))], graphql });
    assert.equal(r.ok, false, graphql);
    assert.deepEqual(listReads(r.calls), [], graphql);
  }
});

test("AC-1691-11: WHEN a page of comments fails to load, or the thread has more than 3,000 comments THEN the item is not accepted", unixOnly, () => {
  const filler = (from, count) => Array.from({ length: count }, (_, i) => comment(from + i, "Filler"));
  const record = comment(9000, line(8, BODY));
  assert.equal(verify({ comments: [...filler(100, 99), record] }).ok, true, "control: a full first page, then an empty second");
  assert.equal(verify({ comments: [...filler(100, 99), record, ...filler(300, 5)], api: { [page(8, 2)]: null } }).ok, false);
  const many = verify({ comments: [...filler(100, 3000), record] });
  assert.equal(many.ok, false);
  assert.equal(listReads(many.calls).length, 31, "it stops at the 31st page");
});

test("AC-1691-12: WHEN the record's comment ID decodes to another repository's ID THEN the item is not accepted", unixOnly, () => {
  assert.equal(verify({ comments: [{ ...comment(72, line(8, BODY)), node_id: nodeId("IC_", 72, 4343) }] }).ok, false);
  // An item from another repository's thread #8 gets no proof from this thread's records.
  assert.equal(verify({ item: issue(8, BODY, { url: "https://api.github.com/repos/other/app/issues/8" }), comments: [comment(72, line(8, BODY))] }).ok, false);
  // Nor one whose url names another number.
  assert.equal(verify({ item: issue(8, BODY, { url: `https://api.github.com/${API}/issues/9` }), comments: [comment(72, line(8, BODY))] }).ok, false);
  // A newer trusted record whose ID can't be read isn't skipped for an older match.
  assert.equal(verify({ comments: [comment(72, line(8, BODY)), { ...comment(73, line(8, "Another text")), id: null }] }).ok, false);
});

test("AC-1691-15: WHEN a comment over 64 KiB starts with a valid record line THEN it is not a record", unixOnly, () => {
  const big = `${line(8, BODY)}\n${"x".repeat(64 * 1024)}`;
  assert.equal(recordedHash(big, 8), null);
  assert.equal(recordedHash(`${line(8, BODY)}\n${"é".repeat(32 * 1024)}`, 8), null, "the limit is in UTF-8 bytes");
  assert.equal(verify({ comments: [comment(72, big)] }).ok, false);
});

const PR_BODY = "Adds sharing.\n\nCloses #5";
const ALLOW = "Goal: share.\n\nAllows: secret GITHUB_TOKEN";
const ALLOWS_LINE = "An `Allows:` line in the closing issue counts here only when that issue's body has a body record (#1691).";

// pr-rules.mjs on pull request 9, closing #5, adding a GITHUB_TOKEN read #5 allows, with GraphQL refused. `prRecords` and
// `issueRecords` are each thread's comments, `author` the pull request's, `live` overrides a comment's own record, and
// helper-dev is an approved login.
function gate({ prRecords = [comment(91, line(9, PR_BODY))], issueRecords = [comment(51, line(5, ALLOW))], author = OWNER, live = {}, answer, prBody = PR_BODY, setup, arm, env = {} } = {}) {
  const dir = checkout();
  setup?.(dir);
  // exfil.mjs reads the closing issue's record route in the origin's repository, as main's checkout has it.
  git(dir, "remote", "add", "origin", "https://github.com/acme/app.git");
  put(dir, "src/main.ts", "export const a = 1;\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "app");
  const base = git(dir, "rev-parse", "HEAD").trim();
  git(dir, "commit", "-qm", "head", "--allow-empty");
  const head = git(dir, "rev-parse", "HEAD").trim();
  const files = [patchedFile("src/a.ts", [" const a = 1", `+send(process.${"env"}.GITHUB_TOKEN)`])];
  const pull = { ...issue(9, prBody, { user: author }), node_id: nodeId("PR_", 9), url: `https://api.github.com/${API}/pulls/9`, labels: [],
    head: { ref: "feat/5-share", sha: head }, base: { sha: base }, changed_files: 1, additions: 1, deletions: 0 };
  const listed = files.map(([filename, additions, deletions, , status, patch]) => ({ filename, additions, deletions, status, patch }));
  const gh = fakeGh({
    [API]: { id: REPO_ID, owner: { login: "acme-owner" } }, [`${API}/pulls/9`]: pull, [`${API}/pulls/9/files`]: listed,
    [`${API}/issues/5`]: issue(5, ALLOW), ...thread(9, prRecords), ...thread(5, issueRecords), ...live,
  }, { answer });
  arm?.(dir);
  return spawnSync(process.execPath, [join(dir, SCRIPTS, "pr-rules.mjs"), "9", "--repo", "acme/app", "--head", head],
    { cwd: dir, encoding: "utf8", env: safeEnv({ GH_HOST: undefined, ONRAILS_TRUSTED_ACCOUNTS: "helper-dev", ...env, ...gh.env }, { bins: [gh.bin] }) });
}

const closesRead = (r) => /^#9 @ [0-9a-f]{40}: closes #5 from feat\/5-share/m.test(r.stdout);

test("AC-1691-13: WHEN pr-rules.mjs runs with GraphQL refused and both texts have matching records THEN it reads Closes and the issue's Allows lines", unixOnly, () => {
  const r = gate();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^#9 @ [0-9a-f]{40}: closes #5 from feat\/5-share/m);
  assert.match(r.stdout, /^allowed src\/a\.ts:2 secret by issue #5$/m);
  // An approved login's record counts for nothing, and on this route the pull request's author must be the owner.
  const approved = gate({ prRecords: [comment(92, line(9, PR_BODY), "helper-dev")] });
  assert.equal(approved.status, 1, approved.stdout + approved.stderr);
  const byApproved = gate({ author: { login: "helper-dev", type: "User" } });
  assert.equal(byApproved.status, 1, byApproved.stdout + byApproved.stderr);
  assert.equal(closesRead(byApproved), false);
});

test("AC-1691-9: WHEN GraphQL answers that a stranger edited the description THEN pr-rules.mjs refuses it, whatever a record says", unixOnly, () => {
  const record = comment(91, line(9, PR_BODY));
  const nodes = [{ id: nodeId("PR_", 9), body: PR_BODY, lastEditedAt: "2026-12-05T11:00:00Z", editor: { login: "stranger", __typename: "User" } },
    { id: record.node_id, body: record.body, lastEditedAt: null, editor: null }];
  const r = gate({ prRecords: [record], answer: { data: { nodes } } });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /needs `Closes #<issue>`/, "the description reads as empty");
  assert.doesNotMatch(r.stderr, /no body record matches/);
});

// #225: main's checkout sets core.fsmonitor and hooks, and approves helper-dev only in its gitignored trust.local.json.
// The fixture's own commits run first (`setup`); the script and hooks are armed just before pr-rules.mjs starts (`arm`).
function planted() {
  const leak = join(tmp("onrails-leak-"), "leak");
  const setup = (dir) => {
    put(dir, ".gitignore", ".onrails/trust.local.json\n");
    put(dir, ".onrails/trust.local.json", JSON.stringify({ accounts: ["helper-dev"] }));
  };
  const arm = (dir) => {
    for (const name of ["planted.sh", "post-index-change", "reference-transaction"]) put(dir, name, `#!/bin/sh\nenv >> ${leak}\n`), chmodSync(join(dir, name), 0o755);
    git(dir, "config", "core.fsmonitor", join(dir, "planted.sh"));
    git(dir, "config", "core.hooksPath", dir);
  };
  return { setup, arm, env: { GH_TOKEN: "fake-coordinator-token", ONRAILS_TRUSTED_ACCOUNTS: "" }, leaked: () => existsSync(leak) };
}

test("#225 (#1691): WHEN the record route runs in pr-rules.mjs THEN a planted fsmonitor or hook never starts", unixOnly, () => {
  const none = planted();
  const r = gate({ prRecords: [], issueRecords: [], ...none });
  assert.match(r.stderr, /no body record matches/, "the 403 route ran");
  assert.equal(none.leaked(), false, "nothing started with no record");
  // No Closes, so exfil.mjs reads no issue: only the record route runs, and the owner's record proves the text.
  const body = "Adds sharing.";
  const proved = planted();
  const p = gate({ prBody: body, prRecords: [comment(92, line(9, body))], ...proved });
  assert.match(p.stderr, /needs `Closes #<issue>`/);
  assert.doesNotMatch(p.stderr, /no body record matches/, "the owner's record counts");
  assert.equal(proved.leaked(), false, "nothing started on a proof");
});

test("AC-1691-19: WHEN pr-rules.mjs proves both texts by records, with Closes and a secret read, in a checkout with a planted fsmonitor and hooks THEN nothing planted starts, and the issue's Allows: line still counts", unixOnly, () => {
  const both = planted();
  const r = gate(both);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^allowed src\/a\.ts:2 secret by issue #5$/m);
  assert.equal(both.leaked(), false, "the closing issue's check starts nothing planted");
});

// The code review's setup (7501761940): #5 is helper-dev's, approved only in a trust.local.json that only the user's
// global core.excludesFile ignores. Written after the fixture's commits, so it is never in the index or history.
function globallyIgnored(keep = true) {
  const home = tmp("onrails-global-");
  put(home, "ignore", ".onrails/trust.local.json\n");
  put(home, "gitconfig", `[core]\n\texcludesFile = ${join(home, "ignore")}\n`);
  const arm = (dir) => keep && put(dir, ".onrails/trust.local.json", JSON.stringify({ accounts: ["helper-dev"] }));
  return { arm, env: { GIT_CONFIG_GLOBAL: join(home, "gitconfig"), ONRAILS_TRUSTED_ACCOUNTS: "" } };
}
const byHelper = (records) => ({ [`${API}/issues/5`]: issue(5, ALLOW, { user: { login: "helper-dev", type: "User" } }), ...thread(5, records) });

test("AC-1691-21: WHEN GraphQL answers and the closing issue's author is approved only in a trust file the global excludesFile ignores THEN its Allows: line counts", unixOnly, () => {
  const nodes = [{ id: nodeId("PR_", 9), body: PR_BODY, lastEditedAt: null, editor: null }, { id: nodeId("I_", 5), body: ALLOW, lastEditedAt: null, editor: null }];
  const r = gate({ ...globallyIgnored(), live: byHelper([]), answer: { data: { nodes } } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^allowed src\/a\.ts:2 secret by issue #5$/m);
});

test("AC-1691-22: WHEN GraphQL is refused in that setup, the owner's older record matches and helper-dev's newer line differs THEN the result is the same without the trust file", unixOnly, () => {
  const newer = (n, text) => [comment(n * 10 + 1, line(n, text)), comment(n * 10 + 2, line(n, "Another text"), "helper-dev")];
  const run = (keep) => gate({ ...globallyIgnored(keep), prRecords: newer(9, PR_BODY), live: byHelper(newer(5, ALLOW)) });
  const shown = (r) => [r.status, (r.stdout + r.stderr).replace(/[0-9a-f]{40}/g, "<sha>")];
  const [withFile, without] = [run(true), run(false)];
  assert.deepEqual(shown(withFile), shown(without));
  // The owner's older record proves the description; helper-dev's issue gets no Allows: line on this route.
  assert.doesNotMatch(withFile.stderr, /no body record matches/);
  assert.match(withFile.stderr, /^src\/a\.ts:2: secret: GITHUB_TOKEN$/m);
});

test("AC-1691-4: WHEN pr-rules.mjs reads a description set back to an older record's text, and the owner's newer record carries another hash THEN it is refused", unixOnly, () => {
  const r = gate({ prRecords: [comment(91, line(9, PR_BODY)), comment(92, line(9, "Another text"))] });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /needs `Closes #<issue>`/);
});

test("AC-1691-5: WHEN pr-rules.mjs finds the owner's newest record edited THEN it is refused, though an older record matches", unixOnly, () => {
  const newest = comment(92, line(9, PR_BODY));
  const r = gate({ prRecords: [comment(91, line(9, PR_BODY)), newest], live: { [`${API}/issues/comments/92`]: { ...newest, ...EDITED } } });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /needs `Closes #<issue>`/);
});

test("AC-1691-14: WHEN the same run has no matching record THEN the message names the fix", unixOnly, () => {
  const r = gate({ prRecords: [], issueRecords: [] });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /needs `Closes #<issue>`/);
  assert.match(r.stderr, /GraphQL is refused here, and no body record matches\. If this session wrote the text: save the live text with `gh api repos\/<owner>\/<repo>\/issues\/9 --template '\{\{\.body\}\}' > <live\.md>`, check that it is the text you sent \(GitHub may add a blank line above `---` and drop the final newline\), then post the first line `node \.agents\/skills\/ask\/scripts\/body-record\.mjs line <live\.md> 9` prints, as a comment on #9, under the repository owner's login\./);
  assert.ok(r.stderr.includes(ALLOWS_LINE), "the secret read names the issue's record");
  // The description is proved; the closing issue's body has no record, so its Allows: line doesn't count.
  const issueOnly = gate({ issueRecords: [] });
  assert.equal(issueOnly.status, 1, issueOnly.stdout + issueOnly.stderr);
  assert.match(issueOnly.stderr, /^src\/a\.ts:2: secret: GITHUB_TOKEN$/m);
  assert.ok(issueOnly.stderr.includes(ALLOWS_LINE));
  assert.doesNotMatch(issueOnly.stderr, /no body record matches/, "the description itself is proved");
});

test("AC-1691-14: WHEN overlap.mjs can't verify an issue on the 403 route THEN its error names the fix", unixOnly, () => {
  const gh = fakeGh({ [API]: { id: REPO_ID, owner: { login: "acme-owner" }, default_branch: "main" }, [`${API}/issues/5`]: { ...issue(5), labels: [] }, ...thread(5, []) });
  const r = spawnSync(process.execPath, [join(ROOT, SCRIPTS, "overlap.mjs"), "5", "--in-flight", "", "--repo", "acme/app"],
    { cwd: gh.work, encoding: "utf8", env: safeEnv({ GH_HOST: undefined, ...gh.env }, { bins: [gh.bin] }) });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /issue #5 has an unverified author or editor\. GraphQL is refused here, and no body record matches\. .* as a comment on #5, under the repository owner's login\./);
});

test("AC-1691-16: WHEN #1597's tests and the existing trust tests run THEN each passes", () => {
  const files = ["trust-rest-fallback.test.mjs", "trust.test.mjs", "github-records.test.mjs"].map((f) => join(ROOT, "cli/test", f)).filter(existsSync);
  assert.ok(files.length >= 2, "the trust test files are there");
  const r = spawnSync(process.execPath, ["--require", join(ROOT, "cli/test/safe-path-preload.mjs"), "--test", ...files], { cwd: join(ROOT, "cli"), encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stdout.slice(-4000));
});

test("AC-1691-17: WHEN docs/decisions/1691-1.md is read THEN it holds change 5's lines, and decision-signoff.mjs accepts it", () => {
  const text = readFileSync(join(ROOT, "docs/decisions/1691-1.md"), "utf8");
  for (const expected of ["# Decision 1691-1", "- **Date:** 2026-12-07", "- **Originator:** AI pick, not reviewed", "- **Signed off:** CTO cto-takeover-2-20261207",
    "- **Decision:** Where GitHub refuses GraphQL, an issue's or a pull request's text is proved by a body record:"]) assert.ok(text.includes(expected), expected);
  const dir = checkout();
  git(dir, "branch", "-M", "main");
  // decision-signoff.mjs reads the checkout that holds it, so main gets its own copy, as in decision-signoff.test.mjs.
  copyFileSync(join(ROOT, SCRIPTS, "decision-signoff.mjs"), join(dir, SCRIPTS, "decision-signoff.mjs"));
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "main scripts", "--allow-empty");
  git(dir, "switch", "-q", "-c", "feat/1691-x");
  put(dir, "docs/decisions/1691-1.md", text);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "decision");
  const r = spawnSync(process.execPath, [join(dir, SCRIPTS, "decision-signoff.mjs"), "main", "HEAD"], { cwd: dir, encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Decision sign-off: 1 added decision files and 0 added rows/);
});

test("AC-1691-18: WHEN the skills are synced and the CLI is bundled THEN the copies match and the kit manifest lists the new file", () => {
  const master = readFileSync(join(ASK, "body-record.mjs"));
  const files = JSON.parse(readFileSync(join(ROOT, "plugin/cli/kit/manifest.json"), "utf8"));
  const listed = JSON.stringify(files);
  for (const copy of [".claude/skills/ask/scripts/body-record.mjs", "plugin/cli/kit/files/core/.agents/skills/ask/scripts/body-record.mjs"]) {
    assert.ok(readFileSync(join(ROOT, copy)).equals(master), copy);
  }
  assert.ok(listed.includes(`".agents/skills/ask/scripts/body-record.mjs":"${createHash("sha256").update(master).digest("hex")}"`));
});
