import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { verifiedText } from "../../.agents/skills/ask/scripts/github-records.mjs";
import { spawnSync } from "./child.mjs";
import { fake, safeEnv, unixOnly } from "./helpers.mjs";
import { git, repo, run } from "./trust-fixtures.mjs";

const ask = new URL("../../.agents/skills/ask/scripts/", import.meta.url);
const writers = new URL("trust-writers.mjs", ask);
const requested = { slug: "acme/app", host: "github.com" };
const canonical = { full_name: "acme/app", host: "github.com" };
const statement = '[trust]\nwriters_trusted = "acme/app"\nhost = "github.com"\n';
// The two-field response recorded at ecb280c7.
const cloudRefusal = {
  message: "GitHub GraphQL is not available from Claude Code sessions; use the REST API (gh api repos/{owner}/{repo}/...). To open a pull request, where this session may: push the branch, then gh api repos/<owner>/<repo>/pulls -f title='<title>' -f head='<branch>' -f base='<base branch>' -f body='<text>' (a draft: add -F draft=true). For review threads, auto-merge, and draft/ready-for-review use the CCR routes on api.github.com: GET /repos/{owner}/{repo}/pulls/{n}/ccr/review_threads, POST /repos/{owner}/{repo}/pulls/{n}/ccr/comments/{comment_id}/resolve (or /unresolve), PUT or DELETE /repos/{owner}/{repo}/pulls/{n}/ccr/auto_merge, POST /repos/{owner}/{repo}/pulls/{n}/ccr/ready_for_review, POST /repos/{owner}/{repo}/pulls/{n}/ccr/convert_to_draft.",
  documentation_url: "https://docs.anthropic.com/en/docs/claude-code/github-actions",
};

function profile(text = statement, fields = {}) {
  const bytes = Buffer.from(text);
  const sha = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
  return { type: "file", path: "docs/profile.toml", encoding: "base64", size: bytes.length,
    content: bytes.toString("base64"), sha, ...fields };
}

function profileEntry({ sha } = profile()) {
  return { path: "docs/profile.toml", type: "blob", mode: "100644", sha };
}

test("AC-1232-2 (check 4): the response must name the requested repository and host", async () => {
  const { sameRepository } = await import(writers);
  assert.equal(sameRepository(requested, canonical), true);
  for (const [name, response] of Object.entries({
    renamed: { ...canonical, full_name: "acme/renamed" },
    transferred: { ...canonical, full_name: "another/app" },
    "wrong host": { ...canonical, host: "github.example" },
    "missing host": { full_name: canonical.full_name },
    "missing canonical name": { slug: canonical.full_name, host: canonical.host },
    "inherited identity": Object.create(canonical),
    "missing response": null,
  })) assert.equal(sameRepository(requested, response), false, name);
  assert.equal(sameRepository(undefined, canonical), false);
  assert.equal(sameRepository({ ...requested, slug: "acme/app\n" }, { ...canonical, full_name: "acme/app\n" }), false);
  assert.equal(sameRepository({ ...requested, host: "github.com\n" }, { ...canonical, host: "github.com\n" }), false);
});

test("AC-1232-2 (check 4): a redirect to the requested repository and host is refused", async () => {
  const { sameRepository } = await import(writers);
  assert.equal(sameRepository(requested, { ...canonical, redirected: true }), false);
});

test("AC-1232-2 (check 5): only an intact profile file with a matching trust statement qualifies", async () => {
  const { writersStatement } = await import(writers);
  assert.equal(writersStatement(profile(), requested, profileEntry()), true);
  const full = '# comment\r\n[identity]\r\nallow_personal_login = true\r\n[ "trust" ] # declaration\r\n' +
    "'writers_trusted' = 'acme/app'\r\n\"host\" = 'github.com' # host\r\n";
  const wrapped = profile(full);
  wrapped.content = wrapped.content.match(/.{1,60}/g).join("\n") + "\n";
  assert.equal(writersStatement(wrapped, requested, profileEntry(wrapped)), true);

  const { size, content } = profile();
  const padded = profile(statement + "\n".repeat((4 - size % 3) % 3));
  assert.match(padded.content, /==$/);
  const nonCanonical = padded.content.slice(0, -3) + "h==";
  for (const [name, response] of Object.entries({
    "missing file": null,
    directory: profile(statement, { type: "dir" }),
    symlink: profile(statement, { type: "symlink" }),
    "wrong path": profile(statement, { path: "docs/other.toml" }),
    "wrong path casing": profile(statement, { path: "docs/Profile.toml" }),
    "wrong encoding": profile(statement, { encoding: "utf8" }),
    "zero bytes": profile(statement, { size: 0 }),
    "negative size": profile(statement, { size: -1 }),
    "fractional size": profile(statement, { size: 1.5 }),
    "string size": profile(statement, { size: String(size) }),
    "oversized file": profile(statement, { size: 1024 * 1024 }),
    "byte count mismatch": profile(statement, { size: size + 1 }),
    "missing content": profile(statement, { content: undefined }),
    "ignored punctuation": profile(statement, { content: content.slice(0, 5) + "!" + content.slice(5) }),
    "ignored spaces": profile(statement, { content: content.slice(0, 5) + " \t" + content.slice(5) }),
    "inherited file metadata": Object.create(profile()),
    "leading newline": profile(statement, { content: "\n" + content }),
    "misplaced newline": profile(statement, { content: content.slice(0, 5) + "\n" + content.slice(5) }),
    "CRLF base64 wrapping": { ...wrapped, content: wrapped.content.replaceAll("\n", "\r\n") },
    "missing padding": { ...padded, content: padded.content.slice(0, -2) },
    "extra padding": { ...padded, content: padded.content + "=" },
    "nonzero padding bits": { ...padded, content: nonCanonical },
    "invalid UTF-8 in comment": profile(Buffer.concat([Buffer.from(statement + "# "), Buffer.from([0xc3, 0x28])])),
    "absent statement": profile('[identity]\nrepository = "acme/app"\n'),
    "explicit off": profile(statement.replace('"acme/app"', "false")),
    "boolean on without name": profile(statement.replace('"acme/app"', "true")),
    "scope from another table": profile(statement.replace("[trust]", "[other]")),
    "scope in a comment": profile(statement.replaceAll(/^./gm, "# $&")),
    "quoted lookalike": profile(statement.replace("[trust]", "note = '[trust]'")),
    "array lookalike": profile(statement.replace("[trust]", 'notes = [\n  [ "trust" ]\n]\n')),
    "missing repository": profile('[trust]\nhost = "github.com"\n'),
    "renamed repository": profile(statement.replace("acme/app", "acme/renamed")),
    "missing host": profile('[trust]\nwriters_trusted = "acme/app"\n'),
    "same slug on another host": profile(statement.replace("github.com", "github.example")),
    "malformed TOML after the statement": profile(statement + "[unterminated\n"),
    "duplicate decoded key": profile(statement + String.raw`"h\u006fst" = "github.com"`),
    "duplicate table": profile(statement + '["trust"]\n'),
  })) assert.equal(writersStatement(response, requested, profileEntry(response ?? profile())), false, name);
});

for (const [name, treeEntry] of Object.entries({
  "a file-shaped response backed by a symlink": { ...profileEntry(), mode: "120000" },
  "an executable blob": { ...profileEntry(), mode: "100755" },
  "another blob SHA": profileEntry(profile("")),
  "a missing tree entry": undefined,
  "a different path": { ...profileEntry(), path: "docs/Profile.toml" },
  "a non-blob tree entry": { ...profileEntry(), type: "tree" },
  "inherited tree metadata": Object.create(profileEntry()),
})) {
  test(`AC-1232-2 (check 5): the profile refuses ${name}`, async () => {
    const { writersStatement } = await import(writers);
    assert.equal(writersStatement(profile(), requested, treeEntry), false);
  });
}

test("AC-1232-2 (check 5): equal missing or malformed blob SHAs do not qualify", async () => {
  const { writersStatement } = await import(writers);
  for (const sha of [undefined, 123, "not-a-sha", `${profile().sha}\n`]) {
    const contents = profile(statement, { sha });
    assert.equal(writersStatement(contents, requested, profileEntry(contents)), false, String(sha));
  }
});

test("AC-1232-2 (check 5): decoded profile bytes must match the shared blob SHA", async () => {
  const { writersStatement } = await import(writers);
  const optedIn = `# Café\n${statement}`;
  // The ID from git hash-object --stdin also checks that the header uses byte length.
  const contents = profile(optedIn, { sha: "496314e56202603fa00f6ed5cad7f0acce61559b" });
  const revoked = profile(optedIn.replace('"acme/app"', "false #off"));
  assert.equal(writersStatement(contents, requested, profileEntry(contents)), true);
  assert.equal(writersStatement({ ...contents, sha: revoked.sha }, requested, profileEntry(revoked)), false);
});

test("AC-1232-2 (check 6): only the exact cloud refusal body with HTTP 403 qualifies", async () => {
  const { isCloudRefusal } = await import(writers);
  const { message, documentation_url } = cloudRefusal;
  const refusal = JSON.stringify({ message, documentation_url });
  assert.equal(isCloudRefusal(403, refusal), true);
  assert.equal(isCloudRefusal(403, JSON.stringify({ documentation_url, message }, null, 2) + "\n"), true);
  for (const status of [502, 401, 200, 1, "403", undefined]) assert.equal(isCloudRefusal(status, refusal), false, String(status));
  for (const [name, body] of Object.entries({
    missing: undefined,
    "parsed object": { message, documentation_url },
    "different message": JSON.stringify({ message: "Bad credentials", documentation_url }),
    "different URL": JSON.stringify({ message, documentation_url: "https://example.test" }),
    "message prefix only": JSON.stringify({ message: message.split(";")[0], documentation_url }),
    "missing field": JSON.stringify({ message }),
    "extra field": JSON.stringify({ message, documentation_url, status: 403 }),
    "duplicate field": `{"message":"first",${refusal.slice(1)}`,
    "escaped duplicate field": String.raw`{"\u006dessage":"first",` + refusal.slice(1),
    "trailing text": refusal + "\ngh: HTTP 403",
    "trailing JSON": refusal + "{}",
  })) assert.equal(isCloudRefusal(403, body), false, name);
});

test("AC-1232-2 (check 7): repository and host casing alone can differ", async () => {
  const { sameRepository, writersStatement } = await import(writers);
  const response = { full_name: "jsmigendevelopment/onRails", host: "github.com" };
  const optsIn = profile(statement.replace("acme/app", response.full_name));
  for (const slug of ["jsmigendevelopment/onrails", "JsMiGeNdEvElOpMeNt/oNrAiLs"]) {
    const mixed = { slug, host: "GitHub.COM" };
    assert.equal(sameRepository(mixed, response), true, slug);
    assert.equal(writersStatement(optsIn, mixed, profileEntry(optsIn)), true, slug);
  }
  const extraSlash = { ...requested, slug: "jsmigendevelopment/onrails/" };
  assert.equal(sameRepository(extraSlash, response), false);
  assert.equal(writersStatement(optsIn, extraSlash, profileEntry(optsIn)), false);
});

test("#1232 part 1: the trust and overlap entry points do not import the new module", () => {
  for (const path of ["trust.mjs", "trust-live.mjs", "github-records.mjs", "../../coordinate/scripts/overlap.mjs"]) {
    const entry = new URL(path, ask);
    assert.doesNotMatch(readFileSync(entry, "utf8"), /trust-writers\.mjs/, entry.pathname);
  }
});

test("AC-1232-2 (main compatibility): verifiedText refuses an owner record without identity", () => {
  const trust = { owner: "acme-owner", accounts: [] };
  const noId = { user: { login: "acme-owner", type: "User" }, body: "No identity" };
  assert.equal(verifiedText(noId, trust), false);
});

function revokedProfileGh(dir) {
  const api = "https://api.github.com/repos/acme/app";
  const owner = { login: "acme-owner", type: "User" };
  const at = "2026-12-02T03:00:00Z";
  const post = { number: 8, id: 9008, node_id: "I_8", url: `${api}/issues/8`, user: owner,
    body: "Owner's issue body", comments: 2, created_at: at, updated_at: "2026-12-02T04:00:00Z" };
  const note = (id, user, body) => ({ id, node_id: `IC_${id}`, url: `${api}/issues/comments/${id}`,
    user, body, created_at: at, updated_at: at });
  const comments = [note(81, owner, "Claimed by coordinator B"), note(82, { login: "stranger", type: "User" }, "Outside comment")];
  const outputs = {
    "api repos/acme/app --jq .owner.login": owner.login,
    "api repos/acme/app/issues/8": JSON.stringify(post),
    "api --paginate repos/acme/app/issues/8/comments --jq .[]": comments.map((item) => JSON.stringify(item)).join("\n"),
    "api repos/acme/app": JSON.stringify({ full_name: "acme/app", default_branch: "main", owner }),
    "api repos/acme/app/contents/docs/profile.toml?ref=main": JSON.stringify(profile("")),
    "api --paginate repos/acme/app/issues/8/timeline?per_page=100 --jq .[].event": "labeled\ncommented",
  };
  fake(dir, "gh", `#!/usr/bin/env node
const argv = process.argv.slice(2);
const host = argv.indexOf("--hostname");
if (host >= 0 && argv.splice(host, 2)[1] !== "github.com") process.exit(1);
const args = argv.join(" ");
const outputs = ${JSON.stringify(outputs)};
if (args === "api graphql --input -") {
  process.stdout.write(${JSON.stringify(JSON.stringify(cloudRefusal))});
  process.stderr.write("gh: HTTP 403\\n");
  process.exitCode = 1;
} else if (Object.hasOwn(outputs, args)) process.stdout.write(outputs[args]);
else process.exitCode = 1;
`);
}

test("AC-1232-2: a committed origin/HEAD opt-in stays withheld after the remote default branch revokes it", unixOnly, () => {
  const setup = repo((work) => {
    mkdirSync(join(work, "docs"));
    writeFileSync(join(work, "docs/profile.toml"), statement);
    git(work, "add", "docs/profile.toml");
    git(work, "commit", "-q", "-m", "profile");
    git(work, "remote", "add", "origin", "https://github.com/acme/app.git");
    git(work, "update-ref", "refs/remotes/origin/main", "HEAD");
    git(work, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
    const committed = spawnSync("git", ["show", "origin/HEAD:docs/profile.toml"], {
      cwd: work, encoding: "utf8", env: safeEnv(),
    });
    assert.equal(committed.status, 0, committed.stderr);
    assert.equal(committed.stdout, statement);
  });
  const out = run({}, ["--issue", "8", "--repo", "acme/app", "--json"], { gh: revokedProfileGh, setup });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, JSON.stringify([
    { kind: "issue", id: 8, login: "acme-owner", trust: "hostile" },
    { kind: "comment", id: 81, login: "acme-owner", trust: "hostile" },
    { kind: "comment", id: 82, login: "stranger", trust: "hostile" },
  ], null, 2) + "\n");
});
