import assert from "node:assert/strict";
import { mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { auth, broad, capture, check, fixture, guide, person } from "./agent-identity-fakes.mjs";
import { fake, put, unixOnly } from "./helpers.mjs";

test("AC-932-1: a classic token with a broad scope makes the identity check fail", unixOnly, () => {
  for (const scope of ["repo", "workflow", "delete_repo", "admin:org", "admin:repo_hook"]) {
    const output = fixture({ user: auth({ login: "acme" }, `x-oauth-scopes: read:org, ${scope}\r\n`) }).run();
    assert.equal(output.status, 1);
    assert.match(output.stdout, /\bbroad\b/);
  }
});

test("AC-932-2: fine-grained tokens and confirmed App installations pass", unixOnly, () => {
  const githubApp = {
    user: auth({ message: "Resource not accessible by integration" }, "", "403 Forbidden"),
    userCode: 1,
    installation: auth({ total_count: 1, repositories: [{ name: "project" }] }),
  };
  for (const credentials of [{ user: auth(person) }, githubApp]) {
    const output = fixture(credentials).run();
    assert.equal(output.status, 0);
    assert.match(output.stdout, /\bnarrow\b/);
  }
  const output = fixture({ ...githubApp, installation: undefined }).run();
  assert.equal(output.status, 1);
  assert.match(output.stdout, /\bunknown\b/);
});

test("AC-932-3: a classic token with the origin owner's login is personal", unixOnly, () => {
  for (const credentials of [
    { user: auth({ login: "acme" }, "X-OAuth-Scopes: public_repo\r\n") },
    { user: auth({ login: "ACME" }, "X-OAuth-Scopes:\r\n"), remote: "git@github.com:acme/project.git" },
  ]) {
    const output = fixture(credentials).run();
    assert.equal(output.status, 1);
    assert.match(output.stdout, /\bpersonal\b/);
  }
  const output = fixture({ user: auth(person, "X-OAuth-Scopes:\r\n") }).run();
  assert.equal(output.status, 1);
  assert.match(output.stdout, /\bunknown\b/);
});

test("AC-932-4: failed, timed out and unparseable identity reads refuse unattended starts", unixOnly, () => {
  for (const credentials of [
    { user: auth(person), userCode: 1 },
    { user: "HTTP/2.0 200 OK\r\nX-OAuth-Scopes repo\r\n\r\n" + JSON.stringify(person) },
    { user: "HTTP/2.0 200 OK\r\n\r\n{" },
    { user: auth({ message: "not an identity" }) },
    { user: auth(person), delay: 60000 },
  ]) {
    const output = fixture(credentials).run(["--unattended"]);
    assert.equal(output.status, 1);
    assert.match(output.stdout, /\bunknown\b.*refused/i);
    assert.equal(output.stdout.trim().split("\n").length, 1);
  }
});

test("AC-932-5: check and doctor output redact the API response and stderr", unixOnly, () => {
  const token = "ghp_" + "X".repeat(36), email = ["hidden", "example.invalid"].join("@");
  const project = fixture({
    user: auth({ ...person, email, token }, "X-OAuth-Scopes: repo\r\n"),
    extraError: `Debug: ${token} ${email}`,
  });
  for (const output of [project.run(), project.doctor()]) {
    assert.ok(!output.stdout.includes(token) && !output.stderr.includes(token), "a token appeared");
    assert.ok(!output.stdout.includes(email) && !output.stderr.includes(email), "an email appeared");
    assert.match(output.stdout, /GitHub agent identity.*\bbroad\b/);
  }
});

test("AC-932-5: Node child tracing cannot print the probe environment", unixOnly, () => {
  const token = "ghp_" + "Y".repeat(36);
  const project = fixture({ extraEnv: {
    GH_TOKEN: token, NODE_DEBUG: ["child", "process"].join("_"), NODE_OPTIONS: "--trace-warnings", FORCE_COLOR: "1",
  } });
  const gh = join(project.bin, "gh");
  fake(project.bin, "gh", readFileSync(gh, "utf8").replace('if (endpoint === "user" && args.includes("--include")) {',
    'if (endpoint === "user" && args.includes("--include")) {\n  if (process.env.NODE_DEBUG || process.env.NODE_OPTIONS) process.exit(2);'));
  for (const output of [project.run(), project.doctor()]) {
    assert.ok(!output.stdout.includes(token) && !output.stderr.includes(token), "parent tracing printed a token");
    assert.match(output.stdout, /GitHub agent identity.*\bbroad\b/);
  }
});

test("AC-932-4: invalid UTF-8 in a scope-free response is unknown", unixOnly, () => {
  const user = Buffer.from(auth({ ...person, name: "marker" }));
  user[user.indexOf("marker")] = 0xff;
  const project = fixture({ user });
  const result = project.run(["--unattended"]);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /\bunknown\b.*refused/i);
  assert.match(project.doctor().stdout, /GitHub agent identity.*\bunknown\b/);
});

test("AC-932-4: prohibited controls in HTTP header and body values are unknown", unixOnly, () => {
  for (const user of [
    auth(person, "X-Ordinary: unexpected\0byte\r\n"),
    auth(person, "X-Ordinary: unexpected\rbyte\r\n"),
    auth(person, "X-Ordinary: line one\r\n\tline two\r\n"),
    auth({ ...person, name: "unexpected\0byte" }),
    auth({ ...person, name: "line one\r\nline two" }),
  ]) {
    const result = fixture({ user }).run(["--unattended"]);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /\bunknown\b.*refused/i);
  }
});

test("AC-932-4: an oversized identity response is discarded", unixOnly, () => {
  const project = fixture({ user: auth({ ...person, name: "x".repeat(1 << 20) }) });
  const result = project.run(["--unattended"]);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /\bunknown\b.*refused/i);
  assert.match(project.doctor().stdout, /GitHub agent identity.*\bunknown\b/);
});

test("AC-932-6: the standalone checker prints a verdict through a symlink", unixOnly, () => {
  const project = fixture({ extraEnv: { NODE_OPTIONS: "--preserve-symlinks-main" } });
  const file = join(project.root, "linked-check.mjs"), folder = join(project.root, "linked-scripts");
  symlinkSync(fileURLToPath(check), file);
  symlinkSync(dirname(fileURLToPath(check)), folder, "dir");
  for (const link of [file, join(folder, "preflight-identity.mjs")]) {
    const result = capture(process.execPath, [link, "--unattended"], project.dir, { ...project.env, PATH: project.path() });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /\bunknown\b.*refused/i);
  }
});

test("AC-932-6: a large Full stack still refuses a broad token", unixOnly, () => {
  const project = fixture();
  const header = "**Level:** full\n";
  put(project.dir, "docs/stack.md", header + "x".repeat((1 << 20) - header.length));
  const result = project.run(["--unattended"]);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /\bbroad\b.*refused/i);
});

test("AC-932-6: a missing or unrecognized automation level refuses unattended starts", unixOnly, () => {
  for (const user of [broad, auth(person)]) {
    for (const level of ["", "unrecognized", "recommended2"]) {
      const result = fixture({ level, user, profile: "[identity]\nallow_personal_login = true\n" }).run(["--unattended"]);
      assert.equal(result.status, 1);
      assert.match(result.stdout, /refused.*automation level/i);
    }
  }
});

test("AC-932-6: the identity check skips a checkout gh and an outside symlink to it", unixOnly, () => {
  const project = fixture();
  const projectBin = join(project.dir, "bin"), outside = join(project.root, "outside");
  const path = join(project.dir, "gh-ran");
  fake(projectBin, "gh", `#!/usr/bin/env node
require("node:fs").writeFileSync(${JSON.stringify(path)}, "");
require("node:fs").writeSync(1, ${JSON.stringify(auth(person))});`, { decoy: true });
  put(outside, ".keep", "");
  symlinkSync(join(projectBin, "gh"), join(outside, "gh"));
  const trusted = project.run(["--unattended"]);
  assert.match(trusted.stdout, /\bbroad\b.*refused/i);
  assert.equal(trusted.status, 1);
  assert.match(project.doctor().stdout, /GitHub agent identity.*\bbroad\b/);
  for (const bin of [projectBin, outside]) {
    project.env.PATH = project.path(bin, project.bin);
    const result = project.run(["--unattended"]);
    assert.match(result.stdout, /\bunknown\b.*refused.*first gh on PATH/i);
    assert.equal(result.status, 1);
    assert.match(project.doctor().stdout, /GitHub agent identity.*\bunknown\b/);
    assert.throws(() => readFileSync(path), { code: "ENOENT" });
  }
});

test("AC-932-6: a checkout gh ahead of the trusted narrow gh makes the loop identity unknown", unixOnly, () => {
  const project = fixture({ user: auth(person) });
  const projectBin = join(project.dir, "bin");
  const marker = join(project.dir, "gh-ran");
  fake(projectBin, "gh", `#!/usr/bin/env node
require("node:fs").writeFileSync(${JSON.stringify(marker)}, "");
require("node:fs").writeSync(1, ${JSON.stringify(broad)});`, { decoy: true });
  const link = join(project.root, "link");
  mkdirSync(join(projectBin, "child"));
  symlinkSync(join(projectBin, "child"), link, "dir");
  assert.match(project.run(["--unattended"]).stdout, /\bnarrow\b/);
  for (const bin of [projectBin, "bin", `${link}${sep}..`]) {
    project.env.PATH = project.path(bin, project.bin);
    const result = project.run(["--unattended"]);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /unknown.*refused.*first gh on PATH/i);
    assert.equal(result.stdout.trim().split("\n").length, 1);
  }
  put(project.dir, "docs/profile.toml", "[identity]\nallow_personal_login = true\n");
  assert.equal(project.run(["--unattended"]).status, 1);
  put(project.dir, "docs/stack.md", "- **Level:** recommended\n");
  const below = project.run(["--unattended"]);
  assert.equal(below.status, 0);
  assert.match(below.stdout, /FYI.*unknown.*first gh on PATH/i);
  assert.throws(() => readFileSync(marker), { code: "ENOENT" });
});

test("AC-932-7: the explicit project profile switch lifts the Full refusal", unixOnly, () => {
  const profile = '[identity] # transition\r\nallow_personal_login = true # temporary\r\nrepository = "acme/project"\r\n';
  const output = fixture({ profile }).run(["--unattended"]);
  assert.equal(output.status, 0);
  assert.match(output.stdout, /broad.*profile lifted the refusal/i);
  assert.equal(output.stdout.trim().split("\n").length, 1);
  for (const profile of [
    '[other]\nallow_personal_login = true\nrepository = "acme/project"\n',
    '[identity]\nallow_personal_login = "true"\nrepository = "acme/project"\n',
    '[identity]\n# allow_personal_login = true\nrepository = "acme/project"\n',
    'example = """\n[identity]\nallow_personal_login = true\nrepository = "acme/project"\n"""\n',
    '[identity]\nallow_personal_login = true\nallow_personal_login = false\nrepository = "acme/project"\n',
  ]) {
    assert.equal(fixture({ profile }).run(["--unattended"]).status, 1);
  }
});

test("AC-932-7: a duplicate or invalid TOML key cannot lift the Full refusal", unixOnly, () => {
  for (const key of [
    '"allow_personal_login" = false', String.raw`"allow_personal_log\u0069n" = false`, "allow_personal_login = invalid",
    '"broken = false', '"allow_personal_login.extra" junk = true',
  ]) {
    const profile = `[identity]\nallow_personal_login = true\nrepository = "acme/project"\n${key}\n`;
    const result = fixture({ profile }).run(["--unattended"]);
    assert.equal(result.status, 1, key);
    assert.match(result.stdout, /\bbroad\b.*refused/i);
  }
});

test("AC-932-7: a TOML comment with triple quotes does not hide the override", unixOnly, () => {
  const template = readFileSync(new URL("../../.agents/skills/idea/templates/profile.toml", import.meta.url), "utf8");
  const profile = template + '\n# An unrelated comment with """\n[identity]\nallow_personal_login = true\nrepository = "acme/project"\n';
  const result = fixture({ profile }).run(["--unattended"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /\bbroad\b.*profile lifted the refusal/i);
});

test("AC-932-7: a fractional machine budget permits a valid identity override", unixOnly, () => {
  const profile = '[machine]\nmin_free_ram_gb = 2.5\n\n[identity]\nallow_personal_login = true\nrepository = "acme/project"\n';
  const result = fixture({ profile }).run(["--unattended"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /\bbroad\b.*profile lifted the refusal/i);
});

test("AC-932-8: the guide names both identities, exact permissions, rulesets and owner steps", () => {
  const skill = readFileSync(new URL("../../.agents/skills/secrets/SKILL.md", import.meta.url), "utf8");
  assert.match(skill, /## References[\s\S]*\| `references\/agent-identity\.md` \|/);
  const doc = readFileSync(new URL(`../../${guide}`, import.meta.url), "utf8");
  for (const wording of [
    /recommend.*fine-grained.*now.*App.*later/i, /selected repositories only/i,
    /Contents\s*\| Read and write/i, /Pull requests\s*\| Read and write/i,
    /Issues\s*\| Read and write/i, /Metadata\s*\| Read/i,
    /no Administration, Secrets, Actions, or repository deletion/i, /no workflow-file access/i, /90 days or less/i,
    /require a pull request/i, /block deletion/i, /block force pushes/i, /bypass/i,
    /one identity per owner/i, /personal login.*off loop machines/i,
    /owner.*`onrails ci local`/i, /credential helpers/i, /SSH keys/i, /other tools/i,
  ]) assert.match(doc, wording);
});
