// #1232 (decision 1232-1): Claude cloud sessions refuse GitHub GraphQL, so the edit-history lookup fails and every
// record stays hostile. The owner can state, in docs/profile.toml on the default branch, that every account and app
// with write access is trusted. Then, where the cloud refusal stopped the lookup or a saved record has no edit history,
// a trusted author's record with a full REST identity in that repository passes. Everything else keeps main's verdict.
// Logins and links here are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { readIdentityProfile } from "../../scripts/identity-profile.mjs";
import { safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { git, run } from "./trust-fixtures.mjs";
import { CLEAN, PARTIAL, STATEMENT, fakeGh, note, outsideNote, ownerNote, post, profileFile } from "./trust-writers-fakes.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ARGS = ["--issue", "8", "--repo", "acme/app", "--json"];
const item = (kind, id, login, trust, body) => ({ kind, id, login, trust, ...(body === undefined ? {} : { body }) });
const bytes = (list) => `${JSON.stringify(list, null, 2)}\n`;
// trust.mjs's exact output on main at 1b4409c5 for these fixtures (captured by running that commit's script).
const MAIN_CLEAN = bytes([item("issue", 8, "acme-owner", "hostile"), item("comment", 81, "acme-owner", "trusted", "Claimed by coordinator B"), item("comment", 82, "stranger", "hostile")]);
const MAIN_WITHHELD = bytes([item("issue", 8, "acme-owner", "hostile"), item("comment", 81, "acme-owner", "hostile"), item("comment", 82, "stranger", "hostile")]);

const verdicts = (out) => {
  assert.equal(out.status, 0, out.stderr);
  return Object.fromEntries(JSON.parse(out.stdout).map((entry) => [entry.id, entry.trust]));
};
const withheld = { 8: "hostile", 81: "hostile", 82: "hostile" };

test("AC-1232-1: WHEN the cloud refuses GraphQL and the default branch states every writer is trusted THEN trusted authors' records pass", unixOnly, () => {
  const out = run({}, ARGS, { gh: fakeGh() });
  assert.deepEqual(verdicts(out), { 8: "trusted", 81: "trusted", 82: "hostile" });
  assert.match(out.stdout, /Owner's issue body/);
  assert.match(out.stdout, /Claimed by coordinator B/);
  assert.doesNotMatch(out.stdout + out.stderr, /cleanup|evil\.example/);
});

test("AC-1232-1: WHEN the cloud refuses GraphQL and the statement holds THEN verifiedText and trustedText accept a trusted author's REST record", unixOnly, () => {
  const dir = tmp("trust-writers-lib-");
  for (const name of ["home", "work", "bin"]) mkdirSync(join(dir, name));
  fakeGh()(join(dir, "bin"));
  const records = join(root, ".agents/skills/ask/scripts/github-records.mjs");
  const script = `
const { trustFromRepo, verifiedText, trustedText } = await import(${JSON.stringify(records)});
const trust = trustFromRepo({ owner: { login: "acme-owner" }, full_name: "acme/app", default_branch: "main" });
const live = ${JSON.stringify([post(), ownerNote(), outsideNote()])};
const saved = ${JSON.stringify(note(83, "acme-owner", "Saved without edit data"))};
const noId = ${JSON.stringify({ user: { login: "acme-owner", type: "User" }, body: "No identity" })};
process.stdout.write(JSON.stringify([...live.map((r) => verifiedText(r, trust)), trustedText(saved, trust), verifiedText(noId, trust)]));`;
  const out = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8", cwd: join(dir, "work"),
    env: safeEnv({ HOME: join(dir, "home"), GH_HOST: undefined, GIT_CEILING_DIRECTORIES: dir, ONRAILS_TRUSTED_ACCOUNTS: "" }, { bins: [join(dir, "bin")] }),
  });
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), [true, true, false, true, false]);
});

test("AC-1232-2: WHEN the statement is absent, off, for another repo, revoked or not a regular file on the default branch THEN main's output stays, byte for byte", unixOnly, () => {
  const cases = {
    "no profile on the default branch": { profile: null },
    "no statement": { profile: profileFile("[identity]\nallow_personal_login = true\n") },
    "another repository": { profile: profileFile('[trust]\nwriters_trusted = "acme/other"\n') },
    "outside the [trust] table": { profile: profileFile('writers_trusted = "acme/app"\n') },
    "a boolean, not a slug": { profile: profileFile("[trust]\nwriters_trusted = true\n") },
    "a symlink the contents API followed": { profile: profileFile(STATEMENT, { path: "docs/other.toml" }) },
    "a symlink entry": { profile: profileFile(STATEMENT, { type: "symlink" }) },
    "a renamed repository": { repo: { full_name: "acme/renamed", default_branch: "main", owner: { login: "acme-owner" } } },
  };
  for (const [name, options] of Object.entries(cases)) {
    const out = run({}, ARGS, { gh: fakeGh(options) });
    assert.equal(out.stdout, MAIN_WITHHELD, name);
  }
});

test("AC-1232-2: WHEN only the local checkout states it (working tree and origin/HEAD) THEN it doesn't count: revoked on the default branch means off", unixOnly, () => {
  const setup = (work) => {
    git(work, "init", "-q");
    writeFileSync(join(work, ".onrails", ".gitignore"), "*\n");
    mkdirSync(join(work, "docs"));
    writeFileSync(join(work, "docs", "profile.toml"), STATEMENT);
    git(work, "add", "docs/profile.toml");
    git(work, "commit", "-q", "-m", "profile");
    git(work, "remote", "add", "origin", "https://github.com/acme/app.git");
    git(work, "update-ref", "refs/remotes/origin/main", "HEAD");
    git(work, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  };
  const out = run({}, ARGS, { gh: fakeGh({ profile: profileFile("") }), setup });
  assert.equal(out.stdout, MAIN_WITHHELD);
});

test("AC-1232-2: WHEN a record can't be proven inside the repository, or a comment's times differ or are missing THEN it stays hostile", unixOnly, () => {
  const cases = {
    "comment edited after creation": [{ comments: [ownerNote({ updated_at: "2026-12-02T03:00:05Z" }), outsideNote()] }, { 8: "trusted", 81: "hostile", 82: "hostile" }],
    "comment with no updated_at": [{ comments: [ownerNote({ updated_at: undefined }), outsideNote()] }, { 8: "trusted", 81: "hostile", 82: "hostile" }],
    "comment with malformed times": [{ comments: [ownerNote({ created_at: "yesterday", updated_at: "yesterday" }), outsideNote()] }, { 8: "trusted", 81: "hostile", 82: "hostile" }],
    "comment from another repository": [{ comments: [ownerNote({ url: "https://api.github.com/repos/acme/other/issues/comments/81" }), outsideNote()] }, { 8: "trusted", 81: "hostile", 82: "hostile" }],
    "comment with no node ID": [{ comments: [ownerNote({ node_id: undefined }), outsideNote()] }, { 8: "trusted", 81: "hostile", 82: "hostile" }],
    "author with no type": [{ comments: [ownerNote({ user: { login: "acme-owner" } }), outsideNote()] }, { 8: "trusted", 81: "hostile", 82: "hostile" }],
    "transferred issue": [{ timeline: ["transferred", "labeled"] }, { 8: "hostile", 81: "trusted", 82: "hostile" }],
    "unreadable timeline": [{ timeline: null }, { 8: "hostile", 81: "trusted", 82: "hostile" }],
    "issue from another repository": [{ issue: post({ url: "https://api.github.com/repos/acme/other/issues/8" }) }, { 8: "hostile", 81: "trusted", 82: "hostile" }],
    "fewer comments than GitHub reports": [{ issue: post({ comments: 3 }) }, withheld],
  };
  for (const [name, [options, expected]] of Object.entries(cases)) {
    assert.deepEqual(verdicts(run({}, ARGS, { gh: fakeGh(options) })), expected, name);
  }
});

test("AC-1232-2: WHEN GraphQL fails some other way THEN main's output stays, byte for byte", unixOnly, () => {
  for (const graph of ["plain-fail", "bad-credentials"]) {
    assert.equal(run({}, ARGS, { gh: fakeGh({ graph }) }).stdout, MAIN_WITHHELD, graph);
  }
});

test("AC-1232-2: WHEN the same slug is read on another host THEN github.com's statement doesn't reach it", unixOnly, () => {
  const log = join(tmp("trust-writers-host-"), "calls.jsonl");
  writeFileSync(log, "");
  const out = run({}, ["--issue", "8", "--repo", "enterprise.example/acme/app", "--json"], {
    gh: fakeGh({ hosts: ["github.com", "enterprise.example"], log }),
  });
  assert.equal(out.stdout, MAIN_WITHHELD);
  const calls = readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.ok(calls.every((call) => call.host === "enterprise.example"), "every call goes to the requested host");
});

test("AC-1232-2: WHEN a saved file has no --repo, or saved edit history names an outside editor THEN it stays hostile", unixOnly, () => {
  const saved = { ...post(), comments: [ownerNote()] };
  assert.deepEqual(verdicts(run(saved, ["--owner", "acme-owner", "--json"], { gh: fakeGh() })), { 8: "hostile", 81: "hostile" });
  const edited = { ...post(), lastEditedAt: "2026-12-02T03:30:00Z", editor: { login: "stranger" }, comments: [] };
  assert.deepEqual(verdicts(run(edited, ["--repo", "acme/app", "--json"], { gh: fakeGh() })), { 8: "hostile" });
  const bare = { ...post(), comments: [ownerNote()] };
  assert.deepEqual(verdicts(run(bare, ["--repo", "acme/app", "--json"], { gh: fakeGh() })), { 8: "trusted", 81: "trusted" });
});

test("AC-1232-3: WHEN GraphQL answers, cleanly or in part THEN the output equals main's, byte for byte, with or without the statement", unixOnly, () => {
  for (const profile of [profileFile(), null]) {
    assert.equal(run({}, ARGS, { gh: fakeGh({ graph: CLEAN, profile }) }).stdout, MAIN_CLEAN);
    assert.equal(run({}, ARGS, { gh: fakeGh({ graph: PARTIAL, profile }) }).stdout, MAIN_WITHHELD);
  }
});

test("#1232: the profile reader takes writers_trusted only as a repository slug in an explicit [trust] table", () => {
  assert.equal(readIdentityProfile(STATEMENT).writersTrusted, "acme/app");
  assert.equal(readIdentityProfile('[trust]\nwriters_trusted = "Acme/App"\n').writersTrusted, "acme/app");
  assert.equal(readIdentityProfile("[trust]\nwriters_trusted = true\n").writersTrusted, undefined);
  assert.equal(readIdentityProfile('[trust]\nwriters_trusted = "acme/."\n').writersTrusted, undefined);
  assert.equal(readIdentityProfile('trust.writers_trusted = "acme/app"\n').writersTrusted, undefined);
  assert.equal(readIdentityProfile('[identity]\nrepository = "acme/app"\n').writersTrusted, undefined);
});
