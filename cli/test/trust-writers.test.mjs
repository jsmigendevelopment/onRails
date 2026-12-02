import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

test("AC-1232-2 checklist 2: only an omitted redirect marker or false qualifies", async () => {
  const { sameRepository } = await import(writers);
  assert.equal(sameRepository(requested, { ...canonical, redirected: false }), true);
  for (const redirected of [null, 0, "", undefined, "false", {}, []])
    assert.equal(sameRepository(requested, { ...canonical, redirected }), false);
});

test("AC-1232-2 checklist 3: host labels are 1–63 bytes and the host is at most 253", async () => {
  const { sameRepository } = await import(writers);
  const label = "x".repeat(63);
  for (const [host, valid] of [["x", true], [label, true], [label + "x", false], ["a..b", false],
    [[label, label, label, "x".repeat(61)].join("."), true], [[label, label, label, "x".repeat(62)].join("."), false]]) {
    assert.equal(sameRepository({ ...requested, host }, { ...canonical, host }), valid, host);
  }
});

test("AC-1232-2 checklist 5: a 57-byte profile advertised as 56 still has the right base64 length", async () => {
  const { writersStatement } = await import(writers);
  const contents = profile(statement.padEnd(57, "\n"));
  assert.equal(contents.size, 57);
  assert.equal(contents.content.length, 4 * Math.ceil(56 / 3));
  assert.equal(writersStatement(contents, requested, profileEntry(contents)), true);
  assert.equal(writersStatement({ ...contents, size: 56 }, requested, profileEntry(contents)), false);
});

test("AC-1232-2 (main compatibility): verifiedText refuses an owner record without identity", () => {
  const trust = { owner: "acme-owner", accounts: [] };
  const noId = { user: { login: "acme-owner", type: "User" }, body: "No identity" };
  assert.equal(verifiedText(noId, trust), false);
});

const path = "repos/acme/onrails";
const liveProfile = () => profile(statement.replace("acme/app", "acme/onRails"));
const api = "https://api.github.com/";
const owner = { login: "acme", type: "User", id: 1, node_id: "U_1" };
const repository = { id: 2, full_name: "Acme/onRails", owner, default_branch: "main" };
const byId = "repositories/2";
const credentials = ["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN"];
const post = { id: 9008, number: 8, node_id: "I_8", repository_url: api + "repos/Acme/onRails",
  url: api + "repos/Acme/onRails/issues/8", user: owner, body: "Modules: app", comments: 1 };
const other = { ...post, id: 9009, node_id: "I_9", number: 9, url: post.url.replace(/8$/, "9") };
const note = { id: 81, node_id: "IC_81", body: "Hidden comment", user: owner };
const withheld = [{ kind: "issue", id: 8, login: "acme", trust: "hostile" },
  { kind: "comment", id: 81, login: "acme", trust: "hostile" }];
const timeline = `${byId}/issues/8/timeline?per_page=100&page=`;
const sha = "1".repeat(40), tip = [{ sha, commit: { tree: { sha } } }];
const frame = (body, status = 200, headers = "") => `HTTP/2.0 ${status}\r\n${headers}\r\n${typeof body === "string" ? body : JSON.stringify(body)}`;
const page = [{ event: "commented", id: note.id, node_id: note.node_id }];
const firstPage = [...page, ...Array.from({ length: 99 }, (_, i) => ({ event: "labeled", id: 100 + i }))];
const link = (url, rel = "next") => `Link: <${url}>; rel="${rel}"\r\n`;

function liveGh({ record = post, notes = [note], contents = liveProfile(), graph = JSON.stringify(cloudRefusal),
  status = 403, graphHeader = "", graphSize = 0, proof = {} } = {}) {
  return (dir) => {
    const calls = {
      [`${path} --jq .owner.login`]: owner.login,
      [path]: JSON.stringify(repository),
      [`${path}/issues/8`]: JSON.stringify(record), [`${path}/issues/9`]: JSON.stringify(other),
      [`--paginate ${path}/issues/8/comments --jq .[]`]: notes.map((item) => JSON.stringify(item)).join("\n"),
      [`--paginate --slurp ${path}/git/matching-refs/heads`]: "[[]]",
    };
    const rest = {
      [path]: frame(repository),
      [byId]: frame(repository),
      [`${path}/issues/8`]: frame(record), [`${path}/issues/9`]: frame(other),
      [`${byId}/issues/8`]: frame(record), [`${byId}/issues/9`]: frame(other),
      [`${timeline}1`]: frame(page), [`${timeline.replace("/8/", "/9/")}1`]: frame(page),
      [`${path}/commits?per_page=1`]: frame(tip),
      [`${path}/contents/docs/profile.toml`]: frame(contents),
      [`${path}/git/trees/${sha}?recursive=1`]: frame({ sha, truncated: false, tree: [profileEntry(contents)] }),
      [`${byId}/commits?per_page=1`]: frame(tip),
      [`${byId}/contents/docs/profile.toml`]: frame(contents),
      [`${byId}/git/trees/${sha}?recursive=1`]: frame({ sha, truncated: false, tree: [profileEntry(contents)] }),
      ...proof,
    };
    const tool = `#!/usr/bin/env node
const fs = process.getBuiltinModule("node:fs");
const args = process.argv.slice(2);
if (process.argv[1].endsWith("/curl")) {
  const rest = ${JSON.stringify(rest)};
  if (${JSON.stringify(credentials)}.some((name) => Object.hasOwn(process.env, name))) process.exit(1);
  if (args[0] !== "--disable" || !fs.readFileSync(0, "utf8").includes("Bearer fixture-token")) process.exit(1);
  const log = process.argv[1] + ".urls";
  let url = args.at(-1);
  for (let hop = 0; hop < 8 && url.startsWith(${JSON.stringify(api)}); hop++) {
    const route = rest[url.slice(${api.length})];
    const visits = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\\n").filter((line) => line === url).length : 0;
    fs.appendFileSync(log, url + "\\n");
    const reply = (Array.isArray(route) ? route[visits] : route) ?? "";
    const location = /^HTTP\\/[^ ]+ 30[1278]\\r?\\nLocation: ([^\\r\\n]+)/i.exec(reply)?.[1];
    if (!location || args.includes("--no-location")) {
      process.stdout.write(reply);
      process.exit(0);
    }
    url = location;
  }
  process.exit(1);
}
const idx = args.indexOf("--hostname");
if (idx >= 0 && args.splice(idx, 2)[1] !== "github.com") process.exit(1);
if (args.join(" ") === "auth token") {
  fs.writeFileSync(process.argv[1] + ".auth", "");
  process.stdout.write("fixture-token");
  process.exit(0);
}
const include = args.includes("--include");
if (include) args.splice(args.indexOf("--include"), 1);
const route = args.slice(1).join(" ");
const calls = ${JSON.stringify(calls)};
if (route === "graphql --input -") {
  fs.readFileSync(0);
  if (include) process.stdout.write(Buffer.from(${JSON.stringify(frame("", status, graphHeader))}, "latin1"));
  process.stdout.write(${JSON.stringify(graph)});
  if (${graphSize}) process.stdout.write(Buffer.alloc(${graphSize} - ${Buffer.byteLength(graph)}, 0x20));
  process.exitCode = ${status >= 400 ? 1 : 0};
} else if (Object.hasOwn(calls, route)) process.stdout.write(calls[route]);
else process.exitCode = 1;
`;
    fake(dir, "gh", tool);
    fake(dir, "curl", tool);
  };
}

const open = (options, setup, env) => run({}, ["--issue", "8", "--repo", "github.com/acme/onrails", "--json"],
  { gh: liveGh(options), setup, env: { GH_HOST: "elsewhere.example", GH_REPO: "elsewhere/repo", ...env } });
function verdict(out) {
  assert.deepEqual([out.status, out.stderr], [0, ""]);
  return JSON.parse(out.stdout).map(({ trust }) => trust);
}

function traceOpen(options) {
  let log;
  const out = open(options, repo((work) => { log = join(work, "../bin/curl.urls"); }));
  return { out, urls: readFileSync(log, "utf8").trim().split("\n") };
}

test("AC-1232-1: trust.mjs waives a standard REST issue body with mixed repository casing", unixOnly, () => {
  assert.deepEqual(verdict(open()), ["trusted", "hostile"]);
});

test("AC-1232-2: curl receives the proof token on stdin with all four credential variables removed", unixOnly, () => {
  const env = Object.fromEntries(credentials.map((name) => [name, "fixture-token"]));
  assert.deepEqual(verdict(open({}, undefined, env)), ["trusted", "hostile"]);
});

test("AC-1232-3: a set NODE_DEBUG keeps main's verdict without asking for a token", unixOnly, () => {
  for (const NODE_DEBUG of ["", "trust-fixture"]) {
    let auth;
    const out = open({}, repo((work) => { auth = join(work, "../bin/gh.auth"); }), { NODE_DEBUG });
    assert.equal(existsSync(auth), false);
    assert.deepEqual(verdict(out), ["hostile", "hostile"]);
    assert.equal(out.stdout, JSON.stringify(withheld, null, 2) + "\n");
  }
});

const probe = (data, args, source) => run(data, args, { gh: liveGh(), env: { GH_HOST: "github.com" }, script(dir) {
  const file = join(dir, "probe.mjs");
  writeFileSync(file, source);
  return file;
} });

test("AC-1232-1: verifiedText in overlap accepts standard REST issues for the candidate and in-flight bodies", unixOnly, () => {
  const overlap = new URL("../../coordinate/scripts/overlap.mjs", ask);
  const out = probe({}, ["8", "--in-flight", "9", "--repo", "acme/onrails"],
    `import { main } from ${JSON.stringify(overlap.href)}; process.exitCode = main(process.argv.slice(3));`);
  assert.equal(out.status, 1, out.stderr);
  assert.match(out.stderr, /#8 and #9 both name module app/);
});

test("AC-1232-2 checklist 6 findings 1–2: a saved body swap and a body-shaped gate comment stay hostile", unixOnly, () => {
  const out = probe({ ...post, body: "Substituted" }, [], `
    import { readFileSync } from "node:fs";
    import { verifiedText, trustedText, gateComments } from ${JSON.stringify(new URL("github-records.mjs", ask).href)};
    const record = JSON.parse(readFileSync(process.argv[2], "utf8"));
    const trust = { owner: "acme", accounts: [] };
    const live = { host: "github.com", slug: "acme/onrails", number: "8" };
    const gate = gateComments([record], trust, () => true);
    console.log(JSON.stringify([trustedText(record, trust), verifiedText(record, trust),
      verifiedText(record, trust, live), gate.comments.length, gate.withheld.length]));
  `);
  assert.deepEqual([out.status, out.stdout, out.stderr], [0, "[false,false,false,0,1]\n", ""]);
});

for (const [name, options] of Object.entries({
  "checklist 1: repository first hop is a redirect": { proof: { [path]: frame("", 301, `Location: ${api + path}\r\n`) } },
  "wrong canonical repository": { proof: { [path]: frame({ full_name: "acme/another", owner }) } },
  "wrong issue repository URL": { record: { ...post, repository_url: api + "repos/another/onRails" } },
  "wrong REST issue body": { proof: { [`${byId}/issues/8`]: frame({ ...post, body: "Substituted" }) } },
  "wrong REST issue node": { proof: { [`${byId}/issues/8`]: frame({ ...post, node_id: "I_9" }) } },
  "non-cloud 403": { graph: '{"message":"Forbidden"}' },
  "cloud body with 502": { status: 502 },
  "checklist 6 finding 2: body-shaped comment duplicates the issue identity": { notes: [{ ...post, body: "Spoofed" }] },
  "checklist 6 finding 3: short comment list": { notes: [] },
  "checklist 6 finding 3: duplicate comment IDs": { record: { ...post, comments: 2 }, notes: [note, note] },
  "checklist 6 finding 3: empty timeline": { proof: { [`${timeline}1`]: frame([]) } },
  "checklist 6 finding 3: malformed timeline": { proof: { [`${timeline}1`]: frame([{}]) } },
  "short nonfinal timeline page": { proof: { [`${timeline}1`]: frame(page, 200, link(api + timeline + "2")), [`${timeline}2`]: frame([{ event: "labeled", id: 82 }]) } },
  "checklist 6 finding 3: missing timeline page": { proof: { [`${timeline}1`]: frame(firstPage, 200, link(api + timeline + "2")) } },
  "checklist 6 finding 3: transfer on last page": { proof: { [`${timeline}1`]: frame(firstPage, 200, link(api + timeline + "2")),
    [`${timeline}2`]: frame([{ event: "transferred", id: 82 }]) } },
})) test(`AC-1232-2 ${name}`, unixOnly, () => {
  const out = open(options);
  assert.ok(verdict(out).every((value) => value === "hostile"));
  assert.doesNotMatch(out.stdout, /Modules:|Hidden comment|Spoofed/);
});

test("AC-1232-2: a timeline event removed between reads shifts the page boundary and withholds the waiver", unixOnly, () => {
  const secondPage = [{ event: "labeled", id: 200 }, { event: "labeled", id: 201 }];
  const next = link(api + timeline + "2");
  const proof = { [`${timeline}1`]: frame(firstPage, 200, next), [`${timeline}2`]: frame(secondPage) };
  assert.deepEqual(verdict(open({ proof })), ["trusted", "hostile"]);
  proof[`${timeline}1`] = [proof[`${timeline}1`], frame([...firstPage.slice(1), secondPage[0]], 200, next)];
  proof[`${timeline}2`] = [proof[`${timeline}2`], frame(secondPage.slice(1))];
  const out = open({ proof });
  assert.deepEqual(verdict(out), ["hostile", "hostile"]);
  assert.doesNotMatch(out.stdout, /Modules:/);
});

test("AC-1232-2: a replacement repository at the original slug cannot supply timeline pages", unixOnly, () => {
  const namedTimeline = timeline.replace(byId, path);
  const { out, urls } = traceOpen({ proof: {
    [`${namedTimeline}1`]: frame([{ event: "labeled", id: 301 }]),
    [`${timeline}1`]: frame(firstPage, 200, link(api + namedTimeline + "2")),
    [`${timeline}2`]: frame([{ event: "transferred", id: 201 }]),
  } });
  assert.deepEqual(verdict(out), ["hostile", "hostile"]);
  assert.deepEqual(urls, [path, `${byId}/issues/8`, `${timeline}1`, `${timeline}2`].map((route) => api + route));
});

for (const [name, changed] of [["type", { event: "labeled" }], ["node ID", { node_id: "IC_changed" }]]) {
  test(`AC-1232-2: a timeline event with the same ID changes ${name} between reads`, unixOnly, () => {
    const proof = { [`${timeline}1`]: [frame(page), frame([{ ...page[0], ...changed }])] };
    assert.deepEqual(verdict(open({ proof })), ["hostile", "hostile"]);
  });
}

test("AC-1232-2: a replacement repository at the original slug cannot supply the profile proof", unixOnly, () => {
  const replacement = { ...repository, id: 3 };
  for (const canonical of [{ ...repository, full_name: "Acme/renamed" }, replacement]) {
    const { out, urls } = traceOpen({ proof: { [path]: [frame(repository), frame(replacement)], [byId]: frame(canonical) } });
    assert.deepEqual(verdict(out), ["hostile", "hostile"]);
    assert.ok(urls.includes(api + byId));
    assert.ok(urls.every((url) => !url.startsWith(api + path + "/commits")));
  }
});

test("AC-1232-2: curl leaves a reachable matching profile behind a first-hop 301", unixOnly, () => {
  const contents = `${byId}/contents/docs/profile.toml`;
  const second = `${contents}/redirected`;
  const { out, urls } = traceOpen({ proof: { [contents]: frame("", 301, `Location: ${api + second}\r\n`), [second]: frame(liveProfile()) } });
  assert.ok(urls.includes(api + contents));
  assert.ok(!urls.includes(api + second));
  assert.deepEqual(verdict(out), ["hostile", "hostile"]);
  assert.equal(out.stdout, JSON.stringify(withheld, null, 2) + "\n");
});

for (const partial of [false, true]) test(`AC-1232-3 checklist 4: ${partial ? "partial" : "clean"} GraphQL bytes match main with either statement`, unixOnly, () => {
  const graph = JSON.stringify({ data: { nodes: [{ id: post.node_id, body: post.body, lastEditedAt: null, editor: null }, null] },
    ...(partial ? { errors: [{ message: "Partial result" }] } : {}) });
  const main = [{ kind: "issue", id: 8, login: "acme", trust: partial ? "hostile" : "trusted", ...(!partial && { body: post.body }) },
    { kind: "comment", id: 81, login: "acme", trust: "hostile" }];
  for (const contents of [liveProfile(), profile("")]) {
    for (const graphHeader of ["", "X-Label: \xe9\r\n"]) {
      const out = open({ graph, status: 200, contents, graphHeader });
      assert.deepEqual([out.status, Buffer.from(out.stdout), Buffer.from(out.stderr)],
        [0, Buffer.from(JSON.stringify(main, null, 2) + "\n"), Buffer.alloc(0)], JSON.stringify(graphHeader));
    }
  }
});

test("AC-1232-3: a GraphQL body at main's 64 MiB limit gives main's output with large headers", unixOnly, () => {
  const graph = JSON.stringify({ data: { nodes: [{ id: post.node_id, body: post.body, lastEditedAt: null, editor: null }, null] } });
  const graphHeader = "X-Padding: ".padEnd(65536, "x") + "\r\n";
  const out = open({ graph, status: 200, graphHeader, graphSize: 64 * 1024 * 1024, contents: profile("") });
  assert.deepEqual(verdict(out), ["trusted", "hostile"]);
  const [issue, comment] = withheld;
  assert.equal(out.stdout, JSON.stringify([{ ...issue, trust: "trusted", body: post.body }, comment], null, 2) + "\n");
});

test("AC-1232-2 checklist 7: a committed origin/HEAD opt-in stays withheld after the remote default branch revokes it", unixOnly, () => {
  const setup = repo((work) => {
    mkdirSync(join(work, "docs"));
    const optedIn = statement.replace("acme/app", "acme/onRails");
    writeFileSync(join(work, "docs/profile.toml"), optedIn);
    git(work, "add", "docs/profile.toml");
    git(work, "commit", "-q", "-m", "profile");
    git(work, "remote", "add", "origin", "https://github.com/acme/onRails.git");
    git(work, "update-ref", "refs/remotes/origin/main", "HEAD");
    git(work, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
    const committed = spawnSync("git", ["show", "origin/HEAD:docs/profile.toml"], {
      cwd: work, encoding: "utf8", env: safeEnv(),
    });
    assert.equal(committed.status, 0, committed.stderr);
    assert.equal(committed.stdout, optedIn);
  });
  const outside = { id: 82, node_id: "IC_82", user: { login: "stranger", type: "User" }, body: "Outside comment" };
  const options = { record: { ...post, comments: 2 }, notes: [note, outside],
    proof: { [`${timeline}1`]: frame([...page, { event: "commented", id: outside.id, node_id: outside.node_id }]) } };
  assert.deepEqual(verdict(open(options)), ["trusted", "hostile", "hostile"]);
  const out = open({ ...options, contents: profile("") }, setup);
  assert.deepEqual(verdict(out), ["hostile", "hostile", "hostile"]);
  assert.equal(out.stdout, JSON.stringify([...withheld, { kind: "comment", id: 82, login: "stranger", trust: "hostile" }], null, 2) + "\n");
});
