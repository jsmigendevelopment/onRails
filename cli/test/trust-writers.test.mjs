// #1232 (decision 1232-1): Claude cloud sessions refuse GitHub GraphQL, so the edit-history lookup fails and every
// record stays hostile. The owner can state, in docs/profile.toml on the default branch, that every account and app
// with write access is trusted. Then, where the cloud refusal stopped the lookup or a saved record has no edit history,
// a trusted author's record with its own REST identity in that repository passes. Everything else keeps main's verdict.
// Logins and links here are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { readIdentityProfile } from "../../scripts/identity-profile.mjs";
import { isRestTime } from "../../.agents/skills/ask/scripts/trust-writers.mjs";
import { safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { run } from "./trust-fixtures.mjs";
import {
  API, CLEAN, LURE, PARTIAL, REPO, STATEMENT, fakeGh, note, originCheckout, outsideNote, ownerNote, post, profileFile,
} from "./trust-writers-fakes.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ARGS = ["--issue", "8", "--repo", "acme/app", "--json"];
const item = (kind, id, login, trust, body) => ({ kind, id, login, trust, ...(body === undefined ? {} : { body }) });
const bytes = (list) => `${JSON.stringify(list, null, 2)}\n`;
// trust.mjs's exact output on main at 1b4409c5 for these fixtures (captured by running that commit's script).
const MAIN_CLEAN = bytes([item("issue", 8, "acme-owner", "hostile"), item("comment", 81, "acme-owner", "trusted", "Claimed by coordinator B"), item("comment", 82, "stranger", "hostile")]);
const MAIN_WITHHELD = bytes([item("issue", 8, "acme-owner", "hostile"), item("comment", 81, "acme-owner", "hostile"), item("comment", 82, "stranger", "hostile")]);
const withheld = { 8: "hostile", 81: "hostile", 82: "hostile" };

// trust.mjs in a checkout of acme/app on github.com, with the fake gh.
const live = (options = {}, args = ARGS, setup = originCheckout()) => run({}, args, { gh: fakeGh(options), setup });
const verdicts = (out) => {
  assert.equal(out.status, 0, out.stderr);
  return Object.fromEntries(JSON.parse(out.stdout).map((entry) => [entry.id, entry.trust]));
};
const sameAsMain = (out, expected, name) => {
  assert.equal(out.status, 0, `${name}: ${out.stderr}`);
  assert.equal(out.stdout, expected, name);
  assert.doesNotMatch(out.stdout + out.stderr, /cleanup|evil\.example/, name);
};

test("AC-1232-1: WHEN the cloud refuses GraphQL and the default branch states every writer is trusted THEN trusted authors' records pass", unixOnly, () => {
  const out = live();
  assert.deepEqual(verdicts(out), { 8: "trusted", 81: "trusted", 82: "hostile" });
  assert.match(out.stdout, /Owner's issue body/);
  assert.match(out.stdout, /Claimed by coordinator B/);
  assert.doesNotMatch(out.stdout + out.stderr, /cleanup|evil\.example/);
});

// Runs `body` as an ES module in a checkout of acme/app with the fake gh, and returns its JSON output.
function library(body, options = {}) {
  const dir = tmp("trust-writers-lib-");
  for (const name of ["home", "work", "bin"]) mkdirSync(join(dir, name));
  mkdirSync(join(dir, "work", ".onrails"));
  originCheckout()(join(dir, "work"));
  fakeGh(options)(join(dir, "bin"));
  const records = join(root, ".agents/skills/ask/scripts/github-records.mjs");
  const script = `const lib = await import(${JSON.stringify(records)});
const trust = lib.trustFromRepo(${JSON.stringify(REPO)});
${body}`;
  const out = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8", cwd: join(dir, "work"),
    env: safeEnv({ HOME: join(dir, "home"), GH_HOST: undefined, GIT_CEILING_DIRECTORIES: dir, ONRAILS_TRUSTED_ACCOUNTS: "" }, { bins: [join(dir, "bin")] }),
  });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}

test("AC-1232-1: WHEN the cloud refuses GraphQL and the statement holds THEN verifiedText, trustedText and gateComments accept a trusted author's record", unixOnly, () => {
  const result = library(`
const issue = ${JSON.stringify(post())};
const saved = ${JSON.stringify(post({ number: 8, body: "Saved issue body" }))};
const list = () => ${JSON.stringify([ownerNote(), outsideNote()])};
const gate = (records) => lib.gateComments(records, trust, () => true).comments.map((c) => c.id);
process.stdout.write(JSON.stringify({
  issue: lib.verifiedText(issue, trust),
  saved: lib.trustedText(saved, trust),
  whole: gate(lib.markComplete(list(), () => 2)),
  cut: gate(lib.markComplete(list(), () => 3)),
  unmarked: gate(list()),
}));`);
  assert.deepEqual(result, { issue: true, saved: true, whole: [81], cut: [], unmarked: [] });
});

test("AC-1232-2: WHEN the statement is absent, off, for another repo, renamed, revoked or not a regular file on the default branch THEN main's output stays, byte for byte", unixOnly, () => {
  const cases = {
    "no profile on the default branch": { profile: null },
    "no statement": { profile: profileFile("[identity]\nallow_personal_login = true\n") },
    "another repository": { profile: profileFile('[trust]\nwriters_trusted = "acme/other"\n') },
    "outside the [trust] table": { profile: profileFile('writers_trusted = "acme/app"\n') },
    "a boolean, not a slug": { profile: profileFile("[trust]\nwriters_trusted = true\n") },
    "a symlink the contents API followed": { profile: profileFile(STATEMENT, { path: "docs/other.toml" }) },
    "a symlink entry": { profile: profileFile(STATEMENT, { type: "symlink" }) },
    "a redirect to a renamed repository that states its own name": {
      repo: { ...REPO, full_name: "acme/renamed" }, profile: profileFile('[trust]\nwriters_trusted = "acme/renamed"\n'),
    },
  };
  for (const [name, options] of Object.entries(cases)) sameAsMain(live(options), MAIN_WITHHELD, name);
});

test("AC-1232-2: WHEN the checkout's origin is another host or repository, or a local copy states it THEN the statement doesn't count", unixOnly, () => {
  sameAsMain(live({}, ARGS, originCheckout("https://github.com/acme/other.git")), MAIN_WITHHELD, "another repository's checkout");
  sameAsMain(live({}, ["--issue", "8", "--repo", "github.com/acme/app", "--json"], originCheckout("https://enterprise.example/acme/app.git")),
    MAIN_WITHHELD, "a checkout on another host");
  // A host-correct copy on another host: its records carry that host's URLs and its profile states the same slug.
  const enterprise = "https://enterprise.example/api/v3/repos/acme/app";
  const log = join(tmp("trust-writers-host-"), "calls.jsonl");
  writeFileSync(log, "");
  const out = live({
    hosts: ["github.com", "enterprise.example"], log,
    issue: post({ url: `${enterprise}/issues/8` }),
    comments: [ownerNote({ url: `${enterprise}/issues/comments/81`, issue_url: `${enterprise}/issues/8` }), outsideNote()],
  }, ["--issue", "8", "--repo", "enterprise.example/acme/app", "--json"]);
  sameAsMain(out, MAIN_WITHHELD, "the same slug on another host");
  const calls = readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.ok(calls.every((call) => call.host === "enterprise.example"), "every call goes to the requested host");
  assert.ok(!calls.some((call) => call.args.includes("contents/")), "the statement isn't read for a host the origin doesn't name");
  const revoked = (work) => {
    originCheckout()(work);
    mkdirSync(join(work, "docs"));
    writeFileSync(join(work, "docs", "profile.toml"), STATEMENT);
  };
  sameAsMain(live({ profile: profileFile("") }, ARGS, revoked), MAIN_WITHHELD, "a local copy after the default branch dropped it");
});

test("AC-1232-2: WHEN a record can't be proven to be itself inside the repository THEN it stays hostile", unixOnly, () => {
  const cases = {
    "comment edited after creation": [{ comments: [ownerNote({ updated_at: "2026-12-02T03:00:05Z" }), outsideNote()] }, { 8: "trusted", 81: "hostile", 82: "hostile" }],
    "comment with no updated_at": [{ comments: [ownerNote({ updated_at: undefined }), outsideNote()] }, { 8: "trusted", 81: "hostile", 82: "hostile" }],
    "comment with malformed times": [{ comments: [ownerNote({ created_at: "yesterday", updated_at: "yesterday" }), outsideNote()] }, { 8: "trusted", 81: "hostile", 82: "hostile" }],
    "comment with an impossible date": [{ comments: [ownerNote({ created_at: "2026-02-30T03:00:00Z", updated_at: "2026-02-30T03:00:00Z" }), outsideNote()] }, { 8: "trusted", 81: "hostile", 82: "hostile" }],
    "comment URL naming another comment": [{ comments: [ownerNote({ url: `${API}/issues/comments/99` }), outsideNote()] }, { 8: "trusted", 81: "hostile", 82: "hostile" }],
    "comment from another repository": [{ comments: [ownerNote({ url: "https://api.github.com/repos/acme/other/issues/comments/81" }), outsideNote()] }, { 8: "trusted", 81: "hostile", 82: "hostile" }],
    "comment with no issue URL": [{ comments: [ownerNote({ issue_url: undefined }), outsideNote()] }, { 8: "trusted", 81: "hostile", 82: "hostile" }],
    "comment with no node ID": [{ comments: [ownerNote({ node_id: undefined }), outsideNote()] }, { 8: "trusted", 81: "hostile", 82: "hostile" }],
    "author with no type": [{ comments: [ownerNote({ user: { login: "acme-owner" } }), outsideNote()] }, { 8: "trusted", 81: "hostile", 82: "hostile" }],
    "issue with no REST id": [{ issue: post({ id: undefined }) }, { 8: "hostile", 81: "trusted", 82: "hostile" }],
    "issue URL naming another issue": [{ issue: post({ url: `${API}/issues/9` }) }, { 8: "hostile", 81: "trusted", 82: "hostile" }],
    "issue from another repository": [{ issue: post({ url: "https://api.github.com/repos/acme/other/issues/8" }) }, { 8: "hostile", 81: "trusted", 82: "hostile" }],
    "transferred issue, its body and its comments": [{ timeline: [[{ event: "transferred" }, { event: "labeled" }]] }, withheld],
    "unreadable timeline": [{ timeline: null }, withheld],
    "a timeline that isn't an event list": [{ timeline: [{ unexpected: { event: "labeled" } }] }, withheld],
    "a timeline entry with no event": [{ timeline: [[{ event: "labeled" }, { actor: {} }]] }, withheld],
    "fewer comments than GitHub reports": [{ issue: post({ comments: 3 }) }, { 8: "trusted", 81: "hostile", 82: "hostile" }],
    "a repository owned by someone else": [{ repo: { ...REPO, owner: { login: "acme-other" } } }, withheld],
  };
  for (const [name, [options, expected]] of Object.entries(cases)) assert.deepEqual(verdicts(live(options)), expected, name);
  assert.equal(isRestTime("2026-12-02T03:00:00Z"), true);
  for (const bad of ["2026-02-30T03:00:00Z", "2026-12-02T24:00:00Z", "2026-12-02T03:00:00.000Z", "2026-12-02T03:00:00+00:00"]) assert.equal(isRestTime(bad), false, bad);
});

test("AC-1232-2: WHEN GraphQL fails some other way, or with a message that only starts like the refusal THEN main's output stays, byte for byte", unixOnly, () => {
  for (const graph of ["plain-fail", "bad-credentials", "near-refusal"]) sameAsMain(live({ graph }), MAIN_WITHHELD, graph);
});

test("AC-1232-2: WHEN a saved file has no --repo, names another owner, or its edit history names an outside editor THEN it stays hostile", unixOnly, () => {
  const saved = { ...post({ body: LURE }), comments: [] };
  for (const args of [["--owner", "acme-owner", "--json"], ["--owner", "outsider", "--repo", "acme/app", "--json"]]) {
    const out = run(args.includes("outsider") ? { ...saved, user: { login: "outsider", type: "User" } } : saved, args, { gh: fakeGh(), setup: originCheckout() });
    assert.deepEqual(verdicts(out), { 8: "hostile" }, args.join(" "));
    assert.doesNotMatch(out.stdout + out.stderr, /cleanup|evil\.example/);
  }
  const edited = { ...post({ body: LURE }), lastEditedAt: "2026-12-02T03:30:00Z", editor: { login: "stranger" }, comments: [] };
  const out = run(edited, ["--repo", "acme/app", "--json"], { gh: fakeGh(), setup: originCheckout() });
  assert.deepEqual(verdicts(out), { 8: "hostile" });
  assert.doesNotMatch(out.stdout + out.stderr, /cleanup|evil\.example/);
  const bare = { ...post(), comments: [ownerNote()] };
  assert.deepEqual(verdicts(run(bare, ["--repo", "acme/app", "--json"], { gh: fakeGh(), setup: originCheckout() })), { 8: "trusted", 81: "hostile" });
});

test("AC-1232-3: WHEN GraphQL answers, cleanly or in part THEN the output equals main's, byte for byte, with or without the statement", unixOnly, () => {
  for (const profile of [profileFile(), null]) {
    sameAsMain(live({ graph: CLEAN, profile }), MAIN_CLEAN, `clean, statement ${profile ? "on" : "off"}`);
    sameAsMain(live({ graph: PARTIAL, profile }), MAIN_WITHHELD, `partial, statement ${profile ? "on" : "off"}`);
  }
});

test("AC-1232-3: WHEN GraphQL answers the first batch and refuses the second THEN the answered batch keeps main's verdicts and only the refused one uses the statement", unixOnly, () => {
  const comments = Array.from({ length: 100 }, (_, k) => note(100 + k, "acme-owner", `Owner note ${k}`));
  const issue = post({ comments: 100 });
  const stranger = { __typename: "User", login: "stranger" };
  // GraphQL's answer for the first batch: the issue edited by an outsider, the comments unedited.
  const nodes = [{ id: "I_8", body: issue.body, lastEditedAt: "2026-12-02T03:30:00Z", editor: stranger },
    ...comments.map((c) => ({ id: c.node_id, body: c.body, lastEditedAt: null, editor: null }))];
  const mixed = verdicts(live({ issue, comments, graph: { mixed: nodes } }));
  const answered = verdicts(live({ issue, comments, graph: { data: { nodes } } }));
  const ids = [8, ...comments.map((c) => c.id)];
  // The first batch holds 100 node IDs: the issue and the first 99 comments.
  for (const id of ids.slice(0, 100)) assert.equal(mixed[id], answered[id], String(id));
  assert.equal(mixed[8], "hostile");
  assert.equal(mixed[ids[100]], "trusted");
});

test("#1232: the profile reader takes writers_trusted only as a repository slug in an explicit [trust] table", () => {
  assert.equal(readIdentityProfile(STATEMENT).writersTrusted, "acme/app");
  assert.equal(readIdentityProfile('[trust]\nwriters_trusted = "Acme/App"\n').writersTrusted, "acme/app");
  assert.equal(readIdentityProfile("[trust]\nwriters_trusted = true\n").writersTrusted, undefined);
  assert.equal(readIdentityProfile('[trust]\nwriters_trusted = "acme/."\n').writersTrusted, undefined);
  assert.equal(readIdentityProfile('trust.writers_trusted = "acme/app"\n').writersTrusted, undefined);
  assert.equal(readIdentityProfile('[identity]\nrepository = "acme/app"\n').writersTrusted, undefined);
});
