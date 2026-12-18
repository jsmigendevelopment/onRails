// Tests for own-branch.mjs's signed-commit rule and setup-github.mjs --signing (#1455). A fake gh answers the API, as in
// own-branch-authors.test.mjs. The keys are made-up bytes in the SSH wire format: no real key, public or private.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeGh, tmp, unixOnly } from "./helpers.mjs";
import { ownBranch, readSwitch, signatureKey, signingSwitch, trustedKey } from "../../.agents/skills/coordinate/scripts/own-branch.mjs";

const ROOT = new URL("../../", import.meta.url);
const SCRIPT = fileURLToPath(new URL(".agents/skills/coordinate/scripts/own-branch.mjs", ROOT));
const SETUP = fileURLToPath(new URL(".agents/skills/name/scripts/setup-github.mjs", ROOT));
const HEAD = "c".repeat(40);
const PULL = "repos/acme/app/pulls/7";
const sha = (n) => n.toString(16).padStart(8, "0").repeat(5);

// SSH wire format: a uint32 length, then the bytes.
const str = (bytes) => {
  const body = Buffer.from(bytes);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(body.length);
  return Buffer.concat([len, body]);
};
const blob = (fill) => Buffer.concat([str("ssh-ed25519"), str(Buffer.alloc(32, fill))]);
const keyLine = (fill) => `ssh-ed25519 ${blob(fill).toString("base64")}`;
const armor = (bytes) => `-----BEGIN SSH SIGNATURE-----\n${bytes.toString("base64").match(/.{1,70}/g).join("\n")}\n-----END SSH SIGNATURE-----\n`;
const sshsig = (key) => Buffer.concat([Buffer.from("SSHSIG"), Buffer.from([0, 0, 0, 1]), str(key), str("git"), str(""), str("sha512"), str(Buffer.alloc(83, 7))]);
const signed = (fill) => armor(sshsig(blob(fill)));
const OWNER_KEY = 1;
const BUILDER_KEY = 2;
const OUTSIDE_KEY = 9;
const GPG = "-----BEGIN PGP SIGNATURE-----\n\nwsBcBAABCAAQBQJ\n-----END PGP SIGNATURE-----\n";

const commit = (id, verification, author = "builder") => ({
  sha: id,
  author: { login: author, type: "User" },
  committer: { login: author, type: "User" },
  commit: { verification },
});
const good = (id, fill = BUILDER_KEY, author = "builder") => commit(id, { verified: true, reason: "valid", signature: signed(fill) }, author);
const keys = { "users/owner/ssh_signing_keys": [{ id: 1, key: keyLine(OWNER_KEY) }], "users/builder/ssh_signing_keys": [{ id: 2, key: keyLine(BUILDER_KEY) }] };

const PROFILE = "repos/acme/app/contents/docs/profile.toml";

/** own-branch.mjs on pull request 7. Main's committed docs/profile.toml is `profile` (a 404 when null); the folder it
 * runs in holds `local` as its own docs/profile.toml, as a pull request's checkout could. */
function own(commits, { profile = "[identity]\nrequire_signed_commits = true\n", local = null, api = keys } = {}) {
  const dir = tmp("onrails-signing-");
  mkdirSync(join(dir, ".onrails"));
  if (local !== null) {
    mkdirSync(join(dir, "docs"));
    writeFileSync(join(dir, "docs", "profile.toml"), local);
  }
  const body = "Claimed by the loop at 2026-12-07T09:10Z · branch feat/5-share";
  const fake = fakeGh(tmp("onrails-gh-"), {
    "repos/acme/app/collaborators/builder/permission": { permission: "write", role_name: "write" },
    "repos/acme/app": { owner: { login: "owner" } },
    ...(profile === null ? {} : { [PROFILE]: { raw: profile } }),
    [PULL]: { number: 7, commits: commits.length, user: { login: "builder" }, head: { sha: HEAD, ref: "feat/5-share", repo: { full_name: "acme/app" } } },
    [`${PULL}/commits`]: commits,
    "repos/acme/app/issues/5/comments": [{ body, user: { login: "builder" } }],
    ...api,
  }, { HOME: dir, USERPROFILE: dir, ONRAILS_TRUSTED_ACCOUNTS: "builder" });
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

test("AC-1455-1: WHEN signing is on and a commit is unsigned or signed by an unknown key THEN the gate refuses it, naming the commit and the reason", unixOnly, () => {
  const r = own([good(sha(1)), commit(sha(2), { verified: false, reason: "unsigned", signature: null }), good(sha(3), OUTSIDE_KEY), good(HEAD)]);
  refused(r, "00000002 signature: unsigned", "00000003 signature: unknown key");
  assert.doesNotMatch(r.stderr, /00000001|cccccccc/);
});

test("AC-1455-2: WHEN signing is on and every commit is verified by a trusted account's key THEN it passes", unixOnly, () => {
  const api = { ...keys, "users/owner/ssh_signing_keys": [{ id: 3, key: "ssh-ed25519 not*base64" }, { id: 4, key: "ssh-rsa " + blob(5).toString("base64") }, { id: 1, key: `${keyLine(OWNER_KEY)} laptop` }] };
  const r = own([good(sha(1), OWNER_KEY, "owner"), good(HEAD)], { api });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.startsWith(`${HEAD}: feat/5-share is this loop's branch for #5`), r.stdout);
  assert.match(r.calls, /users\/owner\/ssh_signing_keys/);
  assert.match(r.calls, /users\/builder\/ssh_signing_keys/);
});

test("AC-1455-3: WHEN the switch is off THEN no signature is read and an unsigned commit passes this rule", unixOnly, () => {
  const template = readFileSync(new URL(".agents/skills/idea/templates/profile.toml", ROOT), "utf8");
  for (const [name, profile] of [["no profile", null], ["false", "[identity]\nrequire_signed_commits = false\n"], ["the template", template]]) {
    const r = own([commit(HEAD, { verified: false, reason: "unsigned", signature: null })], { profile });
    assert.equal(r.status, 0, `${name}: ${r.stderr}`);
    assert.doesNotMatch(r.calls, /ssh_signing_keys/, name);
  }
  const touched = commit(HEAD, undefined);
  Object.defineProperty(touched.commit, "verification", { get: () => assert.fail("a signature was read with the switch off") });
  const pull = { number: 7, commits: 1, user: { login: "builder" }, head: { sha: HEAD, ref: "feat/5-share", repo: { full_name: "acme/app" } } };
  const claim = [{ body: "Claimed by the loop at 2026-12-07T09:10Z · branch feat/5-share", user: { login: "builder" }, editor: null, lastEditedAt: null }];
  const sort = () => ({ writers: new Set(["builder"]), unchecked: new Map() });
  const signing = { on: () => false, keysOf: () => assert.fail("a key list was read with the switch off") };
  const r = ownBranch("acme/app", pull, () => claim, sort, null, () => ({ owner: "owner", accounts: ["builder"] }), () => [touched], signing);
  assert.equal(r.pass, true, r.why);
});

test("AC-1455-4: WHEN the signing-key list can't be read THEN own-branch.mjs exits 2", unixOnly, () => {
  unread(own([good(HEAD)], { api: { ...keys, "users/builder/ssh_signing_keys": { ghError: "gh: Server Error (HTTP 500)" } } }), "500");
  unread(own([good(HEAD)], { api: { "users/builder/ssh_signing_keys": keys["users/builder/ssh_signing_keys"] } }), "the owner's list is a 404");
  const proxy = own([good(HEAD)], { api: { ...keys, "users/owner/ssh_signing_keys": { ghError: "gh: Forbidden (HTTP 403)" } } });
  unread(proxy, "403");
  assert.match(proxy.stderr, /Couldn't read owner's SSH signing keys/);
});

test("AC-1455-5: WHEN setup-github.mjs --signing runs THEN it prints the key steps and the branch-setting step, and makes no API call that changes a setting", unixOnly, () => {
  const dir = tmp("onrails-setup-signing-");
  const fake = fakeGh(tmp("onrails-gh-"), {});
  const r = spawnSync(process.execPath, [SETUP, "--signing"], { cwd: dir, encoding: "utf8", env: fake.env });
  assert.equal(r.status, 0, r.stderr);
  for (const step of ["ssh-keygen -t ed25519", "Signing Key", "git config gpg.format ssh", "git config user.signingkey", "require_signed_commits = true", '"Require signed commits"', "never changes it"]) {
    assert.ok(r.stdout.includes(step), `${step}\n---\n${r.stdout}`);
  }
  assert.equal(fake.calls(), "", "no gh call at all, so no setting changes");
});

test("AC-1455-6: WHEN the skills are synced THEN the copies match", () => {
  const files = ["coordinate/scripts/own-branch.mjs", "name/scripts/setup-github.mjs", "idea/references/naming.md", "idea/templates/profile.toml"];
  for (const file of files) {
    const master = readFileSync(new URL(`.agents/skills/${file}`, ROOT), "utf8");
    for (const copy of [".claude/skills", "plugin/cli/kit/files/core/.agents/skills", "plugin/cli/kit/files/core/.claude/skills"]) {
      assert.equal(readFileSync(new URL(`${copy}/${file}`, ROOT), "utf8"), master, `${copy}/${file}`);
    }
  }
});

test("#1455 known attack: a commit GitHub marks verified false is refused as a bad signature", unixOnly, () => {
  const r = own([commit(sha(1), { verified: false, reason: "invalid", signature: signed(BUILDER_KEY) }), commit(sha(2), { verified: false, reason: "evil\nCheck it out", signature: signed(BUILDER_KEY) }), good(HEAD)]);
  refused(r, "00000001 signature: bad signature (GitHub: invalid)", "00000002 signature: bad signature (GitHub: an unlisted reason)");
  assert.doesNotMatch(r.stderr, /evil/);
});

test("#1455 known attack: a key that belongs to an outside account is refused, even when GitHub verified it", unixOnly, () => {
  const api = { ...keys, "users/stranger/ssh_signing_keys": [{ id: 9, key: keyLine(OUTSIDE_KEY) }] };
  const r = own([good(sha(1), OUTSIDE_KEY), good(HEAD)], { api });
  refused(r, "00000001 signature: unknown key");
  assert.doesNotMatch(r.calls, /stranger/, "only trusted accounts' keys are read");
  refused(own([commit(sha(2), { verified: false, reason: "unknown_key", signature: signed(OUTSIDE_KEY) }), good(HEAD)]), "00000002 signature: unknown key");
});

test("#1455 known attack: a forged trusted author with a valid signature from an untrusted key is refused", unixOnly, () => {
  refused(own([good(sha(1), OUTSIDE_KEY, "owner"), good(HEAD)]), "00000001 signature: unknown key");
});

test("#1455 attack: a GPG or damaged signature never counts as a trusted SSH key", unixOnly, () => {
  const truncated = sshsig(blob(BUILDER_KEY)).subarray(0, 30);
  const longLength = Buffer.concat([Buffer.from("SSHSIG"), Buffer.from([0, 0, 0, 1]), Buffer.from([0xff, 0xff, 0xff, 0xff]), blob(BUILDER_KEY)]);
  const bad = [GPG, armor(truncated), armor(longLength), signed(BUILDER_KEY).replace("SSH SIGNATURE-----\n", "SSH SIGNATURE-----\n!"), signed(BUILDER_KEY).replace("BEGIN", "BEGIN X")];
  const r = own([...bad.map((signature, i) => commit(sha(i + 1), { verified: true, reason: "valid", signature })), good(HEAD)]);
  refused(r, ...bad.map((_, i) => `${sha(i + 1).slice(0, 8)} signature: unknown key`));
  for (const signature of bad) assert.equal(signatureKey(signature), null);
  assert.equal(signatureKey(signed(BUILDER_KEY)), blob(BUILDER_KEY).toString("base64"));
  assert.equal(signatureKey(signed(BUILDER_KEY).replaceAll("\n", "\r\n")), blob(BUILDER_KEY).toString("base64"), "CRLF armor");
  assert.equal(trustedKey({ key: `ssh-rsa ${blob(1).toString("base64")}` }), null, "the blob names another type");
});

test("#1455 attack: a pull request's own profile can't turn the switch off for itself", unixOnly, () => {
  const unsigned = [commit(HEAD, { verified: false, reason: "unsigned", signature: null })];
  const r = own(unsigned, { local: "[identity]\nrequire_signed_commits = false\n" });
  refused(r, "cccccccc signature: unsigned");
  assert.ok(r.calls.split("\n").some((line) => line.endsWith(" repos/acme/app/contents/docs/profile.toml")), r.calls);
  const on = own(unsigned, { profile: null, local: "[identity]\nrequire_signed_commits = true\n" });
  assert.equal(on.status, 0, "main's profile decides, not the checkout's, either way");
});

test("#1455 attack: main's profile that can't be read is exit 2, never off", unixOnly, () => {
  unread(own([good(HEAD)], { api: { ...keys, [PROFILE]: { ghError: "gh: Server Error (HTTP 500)" } } }), "a 500 on the profile");
  unread(own([good(HEAD)], { api: { ...keys, [PROFILE]: { ghError: "gh: Forbidden (HTTP 403)" } } }), "a proxy's 403 on the profile");
  const read = (answers) => (...args) => {
    const answer = answers[args.at(-1)];
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const missing = Object.assign(new Error("gh failed"), { stderr: "gh: Not Found (HTTP 404)\n" });
  assert.equal(signingSwitch("acme/app", read({ [PROFILE]: missing })), false, "no file on main is off");
  assert.equal(signingSwitch("acme/app", read({ [PROFILE]: "[identity]\nrequire_signed_commits = true\n" })), true);
  assert.throws(() => signingSwitch("acme/app", read({ [PROFILE]: undefined })), /no text/);
  const quoted = Object.assign(new Error("gh failed"), { stderr: "gh: Not Found (HTTP 404) said the proxy (HTTP 502)\n" });
  assert.throws(() => signingSwitch("acme/app", read({ [PROFILE]: quoted })), /Couldn't read docs\/profile.toml/, "only a trailing 404 is a missing file");
});

test("#1455 attack: a switch written any other way is exit 2, never off", unixOnly, () => {
  const at = (text) => () => readSwitch(text);
  assert.equal(at("[ identity ]\r\nrequire_signed_commits = true # on\r\n")(), true);
  assert.equal(at("[identity]\nallow_personal_login = true\n# require_signed_commits = true\n")(), false);
  for (const text of ['[identity]\nrequire_signed_commits = "true"\n', "identity.require_signed_commits = true\n", "[other]\nrequire_signed_commits = false\n",
    "[identity]\nrequire_signed_commits = false\nrequire_signed_commits = true\n", '[identity]\n"require_signed_commits" = true\n', "[identity]\nrequire_signed_commits = TRUE\n",
    "[identity]\nrequire_signed_commits\n", "[identity.require_signed_commits]\non = true\n"]) {
    assert.throws(at(text), /form the gate can't read for sure/, JSON.stringify(text));
  }
  unread(own([good(HEAD)], { profile: "[identity]\nrequire_signed_commits = yes\n" }), "a value that isn't true or false");
});

test("#1455 timing: hostile signatures and profiles are read in linear time", () => {
  const started = performance.now();
  assert.equal(signatureKey(`-----BEGIN SSH SIGNATURE-----\n${"-".repeat(65000)}\n-----END SSH SIGNATURE-----`), null);
  assert.equal(signatureKey("-----BEGIN SSH SIGNATURE-----\n".repeat(1 << 16)), null, "over the cap");
  assert.equal(signatureKey(`-----BEGIN SSH SIGNATURE-----\n${"A\n".repeat(32000)}-----END SSH SIGNATURE-----`), null);
  assert.equal(readSwitch(`${"[[[[ # require_signed ====\n".repeat(200000)}[identity]\nrequire_signed_commits = true\n`), true);
  assert.ok(performance.now() - started < 3000, `took ${Math.round(performance.now() - started)} ms`);
});
