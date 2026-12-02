// #1232: Claude cloud sessions refuse GitHub GraphQL, so the edit-history lookup fails and every record stays hostile.
// The owner can state, in docs/profile.toml on the default branch, that every account and app with write access is
// trusted. Then, where the lookup is refused or the history is missing, a trusted author's post passes. Nothing else
// changes: an outside author stays hostile, a known outside editor stays hostile, and a working lookup decides as before.
// Logins and links here are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { readIdentityProfile } from "../../scripts/identity-profile.mjs";
import { safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { LURE, comment, git, run } from "./trust-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const REFUSAL = "gh: GitHub GraphQL is not available from Claude Code sessions; use the REST API (gh api repos/{owner}/{repo}/...). (HTTP 403)";
const STATEMENT = '[trust]\nwriters_trusted = "acme/app"\n';
const ARGS = ["--issue", "8", "--repo", "acme/app", "--json"];

const post = { number: 8, node_id: "I_8", user: { login: "acme-owner", type: "User" }, body: "Owner's issue body" };
const ownerComment = { ...comment(81, "acme-owner", "Claimed by coordinator B"), node_id: "IC_81" };
const outsideComment = { ...comment(82, "stranger"), node_id: "IC_82" };
const strip = ({ lastEditedAt, editor, ...rest }) => rest; // REST never returns edit history.

// A fake gh: REST answers from fixtures; GraphQL is refused the way a cloud session refuses it, or answers `nodes`.
function fakeGh({ nodes } = {}) {
  return (dir) => {
    const outputs = {
      "api repos/acme/app --jq .owner.login": "acme-owner",
      "api repos/acme/app/issues/8": JSON.stringify(post),
      "api --paginate repos/acme/app/issues/8/comments --jq .[]": [ownerComment, outsideComment].map((c) => JSON.stringify(strip(c))).join("\n"),
    };
    const gh = join(dir, "gh");
    writeFileSync(gh, `#!/usr/bin/env node
const argv = process.argv.slice(2);
const at = argv.indexOf("--hostname");
if (at >= 0) argv.splice(at, 2);
const args = argv.join(" ");
const outputs = ${JSON.stringify(outputs)};
const nodes = ${JSON.stringify(nodes ?? null)};
if (args === "api graphql --input -") {
  if (!nodes) { process.stderr.write(${JSON.stringify(REFUSAL)} + "\\n"); process.exit(1); }
  const input = JSON.parse(process.getBuiltinModule("node:fs").readFileSync(0, "utf8"));
  process.stdout.write(JSON.stringify({ data: { nodes: input.variables.ids.map((id) => nodes.find((n) => n.id === id) ?? null) } }));
} else if (Object.hasOwn(outputs, args)) process.stdout.write(outputs[args]);
else process.exitCode = 1;
`);
    chmodSync(gh, 0o755);
  };
}

// A checkout of acme/app whose default branch (origin/HEAD) holds `committed` as docs/profile.toml.
// `working` replaces the file in the working tree afterwards; `origin` changes the remote.
const checkout = ({ committed = STATEMENT, working, origin = "https://github.com/acme/app.git", head = true } = {}) => (work) => {
  git(work, "init", "-q");
  writeFileSync(join(work, ".onrails", ".gitignore"), "*\n");
  mkdirSync(join(work, "docs"));
  writeFileSync(join(work, "docs", "profile.toml"), committed);
  git(work, "add", "docs/profile.toml");
  git(work, "commit", "-q", "-m", "profile");
  git(work, "remote", "add", "origin", origin);
  git(work, "update-ref", "refs/remotes/origin/main", "HEAD");
  if (head) git(work, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  if (working !== undefined) writeFileSync(join(work, "docs", "profile.toml"), working);
};

const verdicts = (out) => {
  assert.equal(out.status, 0, out.stderr);
  return Object.fromEntries(JSON.parse(out.stdout).map((item) => [item.id, item.trust]));
};

test("AC-1232-1: WHEN GraphQL is refused and the default branch states every writer is trusted THEN trusted authors' posts pass", unixOnly, () => {
  const out = run({}, ARGS, { gh: fakeGh(), setup: checkout() });
  assert.deepEqual(verdicts(out), { 8: "trusted", 81: "trusted", 82: "hostile" });
  assert.match(out.stdout, /Owner's issue body/);
  assert.match(out.stdout, /Claimed by coordinator B/);
  assert.doesNotMatch(out.stdout + out.stderr, /cleanup|evil\.example/);
});

test("AC-1232-1: WHEN GraphQL is refused and the statement holds THEN verifiedText and recordTrust accept a trusted author's record", unixOnly, () => {
  const dir = tmp("trust-writers-lib-");
  for (const name of ["home", "work", "bin"]) mkdirSync(join(dir, name));
  mkdirSync(join(dir, "work", ".onrails"));
  checkout()(join(dir, "work"));
  fakeGh()(join(dir, "bin"));
  const records = join(root, ".agents/skills/ask/scripts/github-records.mjs");
  const script = `
const { trustFromRepo, verifiedText, trustedText } = await import(${JSON.stringify(records)});
const trust = trustFromRepo({ owner: { login: "acme-owner" }, full_name: "acme/app" });
const live = ${JSON.stringify([post, ownerComment, outsideComment].map(strip))};
const offline = { number: 9, user: { login: "acme-owner", type: "User" }, body: "Saved without edit data" };
process.stdout.write(JSON.stringify([...live.map((r) => verifiedText(r, trust)), trustedText(offline, trust)]));`;
  const out = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8", cwd: join(dir, "work"),
    env: safeEnv({ HOME: join(dir, "home"), GH_HOST: undefined, GIT_CEILING_DIRECTORIES: dir, ONRAILS_TRUSTED_ACCOUNTS: "" }, { bins: [join(dir, "bin")] }),
  });
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), [true, true, false, true]);
});

test("AC-1232-2: WHEN GraphQL is refused and the statement is missing, for another repo, uncommitted or off the default branch THEN every record stays hostile", unixOnly, () => {
  const cases = {
    "no statement": checkout({ committed: "[identity]\nallow_personal_login = true\n" }),
    "another repository": checkout({ committed: '[trust]\nwriters_trusted = "acme/other"\n' }),
    "only in the working tree": checkout({ committed: "", working: STATEMENT }),
    "no default branch ref": checkout({ head: false }),
    "a checkout of another repository": checkout({ origin: "https://github.com/acme/other.git" }),
    "outside the [trust] table": checkout({ committed: 'writers_trusted = "acme/app"\n' }),
    "not a boolean switch but a slug": checkout({ committed: "[trust]\nwriters_trusted = true\n" }),
  };
  for (const [name, setup] of Object.entries(cases)) {
    const out = run({}, ARGS, { gh: fakeGh(), setup });
    assert.deepEqual(verdicts(out), { 8: "hostile", 81: "hostile", 82: "hostile" }, name);
    assert.doesNotMatch(out.stdout, /Owner's issue body|Claimed by/, name);
  }
});

test("AC-1232-2: WHEN the statement holds but saved edit history names an outside editor THEN the record stays hostile", unixOnly, () => {
  const saved = { ...post, body: LURE, lastEditedAt: "2026-12-02T01:00:00Z", editor: { login: "stranger" }, comments: [] };
  const out = run(saved, ["--owner", "acme-owner", "--json"], { setup: checkout() });
  assert.deepEqual(verdicts(out), { 8: "hostile" });
  assert.doesNotMatch(out.stdout, /cleanup|evil\.example/);
});

test("AC-1232-3: WHEN GraphQL works THEN the statement changes no verdict: an outside editor stays hostile", unixOnly, () => {
  const edited = { lastEditedAt: "2026-12-02T01:00:00Z", editor: { __typename: "User", login: "stranger" } };
  const nodes = [
    { id: "I_8", body: post.body, ...edited },
    { id: "IC_81", body: ownerComment.body, lastEditedAt: null, editor: null },
  ];
  for (const setup of [checkout(), checkout({ committed: "" })]) {
    const out = run({}, ARGS, { gh: fakeGh({ nodes }), setup });
    assert.deepEqual(verdicts(out), { 8: "hostile", 81: "trusted", 82: "hostile" });
  }
});

test("#1232: the profile reader takes writers_trusted only as a repository slug in an explicit [trust] table", () => {
  assert.equal(readIdentityProfile(STATEMENT).writersTrusted, "acme/app");
  assert.equal(readIdentityProfile('[trust]\nwriters_trusted = "Acme/App"\n').writersTrusted, "acme/app");
  assert.equal(readIdentityProfile("[trust]\nwriters_trusted = true\n").writersTrusted, undefined);
  assert.equal(readIdentityProfile('[trust]\nwriters_trusted = "acme/."\n').writersTrusted, undefined);
  assert.equal(readIdentityProfile('trust.writers_trusted = "acme/app"\n').writersTrusted, undefined);
  assert.equal(readIdentityProfile("[identity]\nrepository = \"acme/app\"\n").writersTrusted, undefined);
});
