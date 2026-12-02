import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { verifiedText } from "../../.agents/skills/ask/scripts/github-records.mjs";

const ask = new URL("../../.agents/skills/ask/scripts/", import.meta.url);
const writers = new URL("trust-writers.mjs", ask);
const requested = { slug: "acme/app", host: "github.com" };
const canonical = { full_name: "acme/app", host: "github.com" };
const statement = '[trust]\nwriters_trusted = "acme/app"\nhost = "github.com"\n';

function profile(text = statement, fields = {}) {
  const bytes = Buffer.from(text);
  return { type: "file", path: "docs/profile.toml", encoding: "base64", size: bytes.length,
    content: bytes.toString("base64"), ...fields };
}

test("#1232 check 4: the response must name the requested repository and host", async () => {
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

test("#1232 check 5: only an intact profile file with a matching trust statement qualifies", async () => {
  const { writersStatement } = await import(writers);
  assert.equal(writersStatement(profile(), requested), true);
  const full = '# comment\r\n[identity]\r\nallow_personal_login = true\r\n[ "trust" ] # declaration\r\n' +
    "'writers_trusted' = 'acme/app'\r\n\"host\" = 'github.com' # host\r\n";
  const wrapped = profile(full);
  wrapped.content = wrapped.content.match(/.{1,60}/g).join("\n") + "\n";
  assert.equal(writersStatement(wrapped, requested), true);

  const { size, content } = profile();
  const padded = profile(statement + "\n".repeat((4 - size % 3) % 3));
  assert.match(padded.content, /==$/);
  const nonCanonical = padded.content.slice(0, -3) + "h==";
  assert.deepEqual(Buffer.from(nonCanonical, "base64"), Buffer.from(padded.content, "base64"));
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
  })) assert.equal(writersStatement(response, requested), false, name);
});

test("#1232 check 6: only the exact cloud refusal body with HTTP 403 qualifies", async () => {
  const { isCloudRefusal } = await import(writers);
  // The two-field response recorded at ecb280c7.
  const message = "GitHub GraphQL is not available from Claude Code sessions; use the REST API (gh api repos/{owner}/{repo}/...). To open a pull request, where this session may: push the branch, then gh api repos/<owner>/<repo>/pulls -f title='<title>' -f head='<branch>' -f base='<base branch>' -f body='<text>' (a draft: add -F draft=true). For review threads, auto-merge, and draft/ready-for-review use the CCR routes on api.github.com: GET /repos/{owner}/{repo}/pulls/{n}/ccr/review_threads, POST /repos/{owner}/{repo}/pulls/{n}/ccr/comments/{comment_id}/resolve (or /unresolve), PUT or DELETE /repos/{owner}/{repo}/pulls/{n}/ccr/auto_merge, POST /repos/{owner}/{repo}/pulls/{n}/ccr/ready_for_review, POST /repos/{owner}/{repo}/pulls/{n}/ccr/convert_to_draft.";
  const documentation_url = "https://docs.anthropic.com/en/docs/claude-code/github-actions";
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

test("#1232 check 7: repository and host casing alone can differ", async () => {
  const { sameRepository, writersStatement } = await import(writers);
  const response = { full_name: "jsmigendevelopment/onRails", host: "github.com" };
  const optsIn = profile(statement.replace("acme/app", response.full_name));
  for (const slug of ["jsmigendevelopment/onrails", "JsMiGeNdEvElOpMeNt/oNrAiLs"]) {
    const mixed = { slug, host: "GitHub.COM" };
    assert.equal(sameRepository(mixed, response), true, slug);
    assert.equal(writersStatement(optsIn, mixed), true, slug);
  }
  const extraSlash = { ...requested, slug: "jsmigendevelopment/onrails/" };
  assert.equal(sameRepository(extraSlash, response), false);
  assert.equal(writersStatement(optsIn, extraSlash), false);
});

test("#1232 part 1: the trust and overlap entry points do not import the new module", () => {
  for (const path of ["trust.mjs", "trust-live.mjs", "github-records.mjs", "../../coordinate/scripts/overlap.mjs"]) {
    const entry = new URL(path, ask);
    assert.doesNotMatch(readFileSync(entry, "utf8"), /trust-writers\.mjs/, entry.pathname);
  }
});

test("#1232 main compatibility: verifiedText refuses an owner record without identity", () => {
  const trust = { owner: "acme-owner", accounts: [] };
  const noId = { user: { login: "acme-owner", type: "User" }, body: "No identity" };
  assert.equal(verifiedText(noId, trust), false);
});
