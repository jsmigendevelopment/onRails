import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { fake, put, safeEnv, tmp, unixOnly } from "./helpers.mjs";

const check = new URL("../../.agents/skills/ask/scripts/preflight-identity.mjs", import.meta.url);
const cli = new URL("../bin/cli.mjs", import.meta.url);
const guide = ".agents/skills/secrets/references/agent-identity.md";
const auth = (body, headers = "", status = "200 OK") =>
  `HTTP/2.0 ${status}\r\nContent-Type: application/json\r\n${headers}\r\n${JSON.stringify(body)}\n`;
const person = { login: "loop-agent" };
const broad = auth(person, "X-OAuth-Scopes: read:org, repo\r\n");
const stack = (level) => `## Automation level\n\n- **Level:** ${level}\n`;

function fixture({ user = broad, installation, delay = 0, userCode = 0, extraError = "", remote = "https://github.com/Acme/project.git",
  level = "full", profile } = {}) {
  const root = tmp(), bin = join(root, "bin"), dir = join(root, "project"), here = join(root, "terminal");
  put(dir, "docs/stack.md", stack(level));
  put(here, "README.md", "");
  if (profile !== undefined) put(dir, "docs/profile.toml", profile);
  fake(bin, "gh", `#!/usr/bin/env node
const { writeSync } = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "--version") writeSync(1, "gh version 2.0.0\\n");
if (args[0] !== "api") process.exit(0);
const endpoint = args.at(-1);
if (endpoint === "user" && args.includes("--include")) {
  const reply = () => {
    writeSync(1, ${JSON.stringify(user)});
    writeSync(2, ${JSON.stringify(extraError)});
    process.exitCode = ${userCode};
  };
  if (${delay}) setTimeout(reply, ${delay});
  else reply();
} else if (endpoint === "installation/repositories" && args.includes("--include")) {
  writeSync(1, ${JSON.stringify(installation ?? "")});
  process.exitCode = ${installation ? 0 : 1};
} else process.exitCode = 1;
`);
  fake(bin, "git", `#!/usr/bin/env node
if (process.argv.slice(2).join(" ") === "remote get-url origin") require("node:fs").writeSync(1, ${JSON.stringify(remote)});
else process.exitCode = 1;
`);
  const env = safeEnv({ HOME: here, USERPROFILE: here }, { bins: [bin] });
  const run = (args = [], entry = check) => spawnSync(process.execPath, [fileURLToPath(entry), ...args],
    { cwd: entry === check ? dir : here, env, encoding: "utf8", timeout: 20000 });
  return { run, doctor: () => run(["doctor", dir], cli) };
}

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

test("AC-932-6: afk and coordinate refuse on Full and give an FYI below Full", unixOnly, () => {
  const command = "node .agents/skills/ask/scripts/preflight-identity.mjs --unattended";
  for (const skill of ["afk", "coordinate"]) {
    const text = readFileSync(new URL(`../../.agents/skills/${skill}/SKILL.md`, import.meta.url), "utf8");
    const beforeStart = text.split(skill === "afk" ? "**Check usage**" : "**One sweep timer,**")[0];
    assert.ok(beforeStart.includes(command), `${skill} must check before starting unattended work`);
  }
  const full = fixture().run(["--unattended"]);
  assert.equal(full.status, 1);
  assert.ok(full.stdout.includes(guide));
  assert.match(full.stdout, /broad.*refused/i);
  assert.equal(full.stdout.trim().split("\n").length, 1);
  for (const level of ["recommended", "hands-on", "custom"]) {
    const below = fixture({ level }).run(["--unattended"]);
    assert.equal(below.status, 0);
    assert.match(below.stdout, /FYI.*broad/i);
  }
  const narrow = fixture({ user: auth(person) }).run(["--unattended"]);
  assert.equal(narrow.status, 0);
  assert.match(narrow.stdout, /\bnarrow\b/);
});

test("AC-932-7: the explicit project profile switch lifts the Full refusal", unixOnly, () => {
  const profile = "[identity] # transition\r\nallow_personal_login = true # temporary\r\n";
  const output = fixture({ profile }).run(["--unattended"]);
  assert.equal(output.status, 0);
  assert.match(output.stdout, /broad.*profile lifted the refusal/i);
  assert.equal(output.stdout.trim().split("\n").length, 1);
  for (const profile of [
    "[other]\nallow_personal_login = true\n",
    '[identity]\nallow_personal_login = "true"\n',
    "[identity]\n# allow_personal_login = true\n",
    'example = """\n[identity]\nallow_personal_login = true\n"""\n',
    "[identity]\nallow_personal_login = true\nallow_personal_login = false\n",
  ]) {
    assert.equal(fixture({ profile }).run(["--unattended"]).status, 1);
  }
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
