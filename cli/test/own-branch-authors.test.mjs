// Tests for own-branch.mjs's commit identities (#1452). A fake gh answers the API, as in own-branch.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeGh, tmp, unixOnly } from "./helpers.mjs";
import { decide } from "../../.agents/skills/coordinate/scripts/agent-files.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/own-branch.mjs", import.meta.url));
const HEAD = "c".repeat(40);
const PULL = "repos/acme/app/pulls/7";
const sha = (n) => n.toString(16).padStart(8, "0").repeat(5);
const user = (login, type = "User") => login && { login, type };
const commit = (id, { author = "owner", committer = author, verified = false } = {}) => ({
  sha: id,
  author: typeof author === "string" ? user(author) : author,
  committer: typeof committer === "string" ? user(committer) : committer,
  commit: { author: { name: "Owner", email: "owner@example.com" }, verification: { verified } },
});
/** `others` commits before an owner's head commit. */
const history = (...others) => [...others, commit(HEAD)];

/** own-branch.mjs on pull request 7, whose commit list is `commits` and whose count is `count`. */
function own(commits, { count = commits.length, api = {}, accounts = "builder", claim = "builder", opener = "builder" } = {}) {
  const dir = tmp("onrails-authors-");
  mkdirSync(join(dir, ".onrails"));
  const body = "Claimed by the loop at 2026-11-26T09:10Z · branch feat/5-share";
  const fake = fakeGh(tmp("onrails-gh-"), {
    "repos/acme/app/collaborators/builder/permission": { permission: "write", role_name: "write" },
    "repos/acme/app": { owner: { login: "owner" } },
    [PULL]: { number: 7, commits: count, user: { login: opener }, head: { sha: HEAD, ref: "feat/5-share", repo: { full_name: "acme/app" } } },
    [`${PULL}/commits`]: commits,
    "repos/acme/app/issues/5/comments": [{ body, user: { login: claim }, editor: null, lastEditedAt: null }],
    ...api,
  }, { HOME: dir, USERPROFILE: dir, ONRAILS_TRUSTED_ACCOUNTS: accounts });
  return { ...spawnSync(process.execPath, [SCRIPT, "7", "--repo", "acme/app"], { cwd: dir, encoding: "utf8", env: fake.env }), calls: fake.calls() };
}

function refused(r, ...lines) {
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.stdout, "", "no sha to check out");
  for (const line of lines) assert.ok(r.stderr.split("\n").includes(line), `${line}\n---\n${r.stderr}`);
}

function unread(r, name) {
  assert.equal(r.status, 2, `${name}: ${r.stderr}`);
  assert.equal(r.stdout, "", name);
  assert.match(r.stderr, /Check nothing out/, name);
}

test("AC-1452-1: WHEN a commit's author or committer is a shared vendor identity THEN it is refused, naming the commit", unixOnly, () => {
  for (const [login, type] of [["claude", "User"], ["Copilot", "Bot"], ["chatgpt-codex-connector[bot]", "Bot"], ["codex", "User"]]) {
    refused(own(history(commit(sha(1), { author: user(login, type), committer: "owner" }))), `00000001 author: ${login} (a shared identity)`);
    refused(own(history(commit(sha(2), { committer: user(login, type) }))), `00000002 committer: ${login} (a shared identity)`);
  }
  refused(own(history(commit(sha(3), { author: "claude" })), { accounts: "builder,claude" }), "00000003 author: claude (a shared identity)");
});

test("AC-1452-2: WHEN one commit is by an outside account THEN exit 1 names that commit only", unixOnly, () => {
  const r = own(history(commit(sha(1)), commit(sha(2), { author: "stranger" }), commit(sha(3), { author: "builder" })));
  refused(r, "00000002 author: stranger (not the owner or an approved account)", "00000002 committer: stranger (not the owner or an approved account)");
  assert.doesNotMatch(r.stderr, /00000001|00000003|cccccccc/);
});

test("AC-1452-2: WHEN every commit is the owner's or an approved account's THEN it passes", unixOnly, () => {
  const r = own(history(commit(sha(1), { author: "Owner" }), commit(sha(2), { author: "builder", committer: "owner" })));
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.startsWith(`${HEAD}: feat/5-share is this loop's branch for #5`), r.stdout);
});

test("AC-1452-3: WHEN a commit's email links to no GitHub account THEN it is refused", unixOnly, () => {
  refused(own(history(commit(sha(1), { author: null, committer: "owner" }))), "00000001 author: no linked account");
  refused(own(history(commit(sha(2), { committer: null }))), "00000002 committer: no linked account");
  refused(own(history(commit(sha(3), { author: {}, committer: "owner" }))), "00000003 author: no linked account");
});

test("AC-1452-1: web-flow passes as committer only on a verified commit whose author passes", unixOnly, () => {
  const flow = (more) => history(commit(sha(1), { committer: "web-flow", verified: true, ...more }));
  assert.equal(own(flow()).status, 0);
  const unverified = "00000001 committer: web-flow (on a commit GitHub doesn't mark verified)";
  for (const verified of [false, "true", undefined]) refused(own(flow({ verified: verified ?? null })), unverified);
  refused(own(flow({ verified: false }), { accounts: "builder,web-flow" }), unverified);
  refused(own(flow({ author: "stranger" })), "00000001 author: stranger (not the owner or an approved account)");
  refused(own(flow({ author: "web-flow" }), { accounts: "builder,web-flow" }), "00000001 author: web-flow (not the owner or an approved account)");
});

test("AC-1452-4: WHEN the commit list can't be read in full THEN own-branch.mjs exits 2", unixOnly, () => {
  const two = history(commit(sha(1)));
  const pull = { number: 7, commits: 2, user: { login: "builder" }, head: { sha: HEAD, ref: "feat/5-share", repo: { full_name: "acme/app" } } };
  const moved = (more) => ({ api: { [PULL]: { sequence: [pull, { ...pull, ...more }] } } });
  const cases = {
    "one short": own(two, { count: 3 }),
    "one extra": own(two, { count: 1 }),
    "a repeated entry": own([commit(HEAD), commit(HEAD)]),
    "no head in the list": own([commit(sha(1)), commit(sha(2))]),
    "no count": own(two, { count: null }),
    "an empty history": own([], { count: 0 }),
    "an entry with no sha": own(history({ ...commit(sha(1)), sha: undefined })),
    "an API error": own(two, { api: { [`${PULL}/commits`]: { ghError: "gh: Server Error (HTTP 502)" } } }),
    "no list at all": own(two, { api: { [`${PULL}/commits`]: { ghError: "gh: Not Found (HTTP 404)" } } }),
    "a moved head": own(two, moved({ head: { ...pull.head, sha: sha(9) } })),
    "a moved count": own(two, moved({ commits: 3 })),
  };
  for (const [name, r] of Object.entries(cases)) unread(r, name);
  const full = [...Array.from({ length: 249 }, (_, i) => commit(sha(i + 1))), commit(HEAD)];
  assert.equal(own(full).status, 0, "250 of 250 is a whole list");
});

test("AC-1452-4: WHEN the API has no commit count and no commit list THEN own-branch.mjs exits 2 with no pass line", unixOnly, () => {
  // The fixture shape from before #1452: it must fail closed.
  const old = { number: 7, user: { login: "builder" }, head: { sha: HEAD, ref: "feat/5-share", repo: { full_name: "acme/app" } } };
  const r = own(history(), { api: { [PULL]: old, [`${PULL}/commits`]: undefined } });
  unread(r, "the old shape");
  assert.match(r.stderr, /Couldn't read #7's commits/);
});

test("AC-1452-5: WHEN the gate reads a claim THEN its pass line names the claimer's login", unixOnly, () => {
  const r = own(history(), { claim: "owner", api: { "repos/acme/app/collaborators/owner/permission": { permission: "admin" } } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `${HEAD}: feat/5-share is this loop's branch for #5, claimed by owner\n`);
});

test("AC-1452-5: WHEN the agent-file guard reads a verdict THEN its line names the login, not the header's name", () => {
  const say = (verdict, login) => ({ body: `Coordinator A\nWeakening review: ${verdict} @ ${HEAD}`, user: { login } });
  const at = { changed: ["AGENTS.md"], stack: "- **Level:** full", personRow: { ok: true, id: "1" }, head: HEAD, trusted: new Set(["builder", "keeper"]) };
  assert.equal(decide({ ...at, comments: [say("pass", "builder"), say("pass", "stranger")] }).why, `the weakening review passed at ${HEAD}, by builder`);
  assert.ok(decide({ ...at, comments: [say("pass", "builder"), say("fail", "keeper")] }).why.startsWith(`The weakening review failed at ${HEAD}, by keeper.`));
  assert.match(decide({ ...at, withheld: [say("pass", "keeper")] }).why, new RegExp(`edited verdict at ${HEAD} from keeper\\.`));
});

test("AC-1452-6: WHEN the pull request is Dependabot's THEN this rule doesn't decide it", unixOnly, () => {
  const r = own(history(), { opener: "dependabot[bot]" });
  assert.equal(r.status, 1, r.stderr);
  assert.doesNotMatch(r.stderr, /shared identity|identity isn't the owner's/);
  assert.match(r.stderr, /dependabot\//, "its own branch rule refused it");
});

test("AC-1452-1: the commits are read only after the opener and claim checks pass", unixOnly, () => {
  for (const more of [{ claim: "stranger" }, { opener: "stranger" }]) {
    const r = own(history(), more);
    assert.equal(r.status, 1, r.stderr);
    assert.doesNotMatch(r.calls, /pulls\/7\/commits/);
  }
});

test("AC-1452-7: the #1360 shape, one merge commit authored and committed by claude, is refused", unixOnly, () => {
  const merge = { ...commit("069ccf21".repeat(5), { author: "claude" }), parents: [{ sha: sha(1) }, { sha: sha(2) }] };
  refused(own(history(commit(sha(1)), merge)), "069ccf21 author: claude (a shared identity)", "069ccf21 committer: claude (a shared identity)");
});

test("AC-1452-7: an owner-named author with an unlinked email is refused", unixOnly, () => {
  // The fixture's git name says "Owner"; GitHub linked the email to nobody.
  refused(own(history(commit(sha(1), { author: null, committer: null }))), "00000001 author: no linked account", "00000001 committer: no linked account");
});

test("AC-1452-7: a [bot] committer that isn't approved is refused", unixOnly, () => {
  refused(own(history(commit(sha(1), { committer: user("vendor-app[bot]", "Bot") }))), "00000001 committer: vendor-app[bot] (a shared identity)");
});

test("AC-1452-7: a 251-commit pull request whose list is cut at 250 exits 2", unixOnly, () => {
  const cut = [commit(HEAD), ...Array.from({ length: 249 }, (_, i) => commit(sha(i + 1)))];
  unread(own(cut, { count: 251 }), "cut at 250");
});
