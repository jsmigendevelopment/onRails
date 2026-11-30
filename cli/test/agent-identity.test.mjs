import assert from "node:assert/strict";
import { closeSync, mkdirSync, openSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { fake, put, tmp, unixOnly } from "./helpers.mjs";
import { ownNode } from "./safe-path-preload.mjs";

const check = new URL("../../.agents/skills/ask/scripts/preflight-identity.mjs", import.meta.url);
const cli = new URL("../bin/cli.mjs", import.meta.url);
const guide = ".agents/skills/secrets/references/agent-identity.md";
const auth = (body, headers = "", status = "200 OK") =>
  `HTTP/2.0 ${status}\r\nContent-Type: application/json\r\n${headers}\r\n${JSON.stringify(body)}\n`;
const person = { login: "loop-agent" };
const broad = auth(person, "X-OAuth-Scopes: read:org, repo\r\n");
const stack = (level) => `## Automation level\n\n- **Level:** ${level}\n`;

function capture(file, args, cwd, env) {
  const dir = tmp(), out = join(dir, "stdout"), err = join(dir, "stderr");
  const stdout = openSync(out, "w"), stderr = openSync(err, "w");
  try {
    const result = spawnSync(file, args, { cwd, env, stdio: ["ignore", stdout, stderr], timeout: 20000 });
    assert.ifError(result.error);
    return { status: result.status, stdout: readFileSync(out, "utf8"), stderr: readFileSync(err, "utf8") };
  } finally {
    closeSync(stdout);
    closeSync(stderr);
  }
}

function fixture({ user = broad, installation, delay = 0, userCode = 0, extraError = "", remote = "https://github.com/Acme/project.git",
  level = "full", profile, extraEnv = {} } = {}) {
  const root = tmp(), bin = join(root, "bin"), dir = join(root, "project"), here = join(root, "terminal");
  put(dir, "docs/stack.md", stack(level));
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "reply.bin"), Buffer.from(user));
  // Separate Git roots keep the fake tools outside both even when TMPDIR is in a checkout.
  for (const repo of [dir, here]) mkdirSync(join(repo, ".git"), { recursive: true });
  if (profile !== undefined) put(dir, "docs/profile.toml", profile);
  fake(bin, "gh", `#!/usr/bin/env node
const { readFileSync, writeFileSync, writeSync } = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "--version") writeSync(1, "gh version 2.0.0\\n");
if (args[0] !== "api") process.exit(0);
const endpoint = args.at(-1);
if (endpoint === "user" && args.includes("--include")) {
  const reply = () => {
    writeFileSync(1, readFileSync(${JSON.stringify(join(root, "reply.bin"))}));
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
  const path = (...bins) => [...bins, dirname(ownNode)].join(delimiter);
  const env = { HOME: here, USERPROFILE: here, PATH: path(bin), ...extraEnv };
  const run = (args = [], entry = check) => capture(process.execPath, [fileURLToPath(entry), ...args], entry === check ? dir : here, env);
  return { root, dir, bin, env, path, run, doctor: () => run(["doctor", dir], cli) };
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

test("AC-932-4: an oversized identity response is discarded", unixOnly, () => {
  const project = fixture({ user: auth({ ...person, name: "x".repeat(1 << 20) }) });
  const result = project.run(["--unattended"]);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /\bunknown\b.*refused/i);
  assert.match(project.doctor().stdout, /GitHub agent identity.*\bunknown\b/);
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
require("node:fs").writeSync(1, ${JSON.stringify(auth(person))});`);
  put(outside, ".keep", "");
  symlinkSync(join(projectBin, "gh"), join(outside, "gh"));
  for (const bin of [projectBin, outside]) {
    project.env.PATH = project.path(bin, project.bin);
    const result = project.run(["--unattended"]);
    assert.match(result.stdout, /\bbroad\b.*refused/i);
    assert.equal(result.status, 1);
    assert.match(project.doctor().stdout, /GitHub agent identity.*\bbroad\b/);
    assert.throws(() => readFileSync(path), { code: "ENOENT" });
  }
});

for (const [skill, next] of [["afk", "presence timers"], ["coordinate", "timers dispatch"]]) {
  test(`AC-932-6: ${skill} gates ${next} on a successful explicit verdict`, unixOnly, () => {
    const text = readFileSync(new URL(`../../.agents/skills/${skill}/SKILL.md`, import.meta.url), "utf8");
    const start = text.split(skill === "afk" ? "**Check usage**" : "**One sweep timer,**")[0];
    const command = /\x60\x60\x60sh\n([^]*?)\n[ \t]*\x60\x60\x60/.exec(start)?.[1];
    assert.ok(command, `${skill} needs an executable gate before ${next}`);
    const run = (level, stub) => {
      const project = fixture({ level });
      const scripts = ".agents/skills/ask/scripts";
      if (stub === undefined) {
        mkdirSync(join(project.dir, dirname(scripts)), { recursive: true });
        symlinkSync(dirname(fileURLToPath(check)), join(project.dir, scripts), "dir");
      } else put(project.dir, `${scripts}/preflight-identity.mjs`, stub);
      return capture("/bin/sh", ["-c", `${command}\nprintf '%s\\n' '${next}'`], project.dir, project.env);
    };
    const full = run("full");
    assert.equal(full.status, 1);
    assert.match(full.stdout, /\bbroad\b.*refused/i);
    assert.ok(!full.stdout.includes(next));
    for (const stub of [
      "",
      'process.stdout.write("probe completed\\n");',
      'process.stdout.write("FYI · GitHub agent identity · \\n");',
      'process.stdout.write("GitHub agent identity · narrow\\n"); process.exitCode = 1;',
    ]) {
      const silent = run("full", stub);
      assert.equal(silent.status, 1);
      assert.ok(!silent.stdout.includes(next));
    }
    const below = run("recommended");
    assert.equal(below.status, 0);
    assert.match(below.stdout, /FYI.*\bbroad\b/);
    assert.ok(below.stdout.includes(next));
  });
}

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

test("AC-932-7: a duplicate or invalid TOML key cannot lift the Full refusal", unixOnly, () => {
  for (const key of [
    '"allow_personal_login" = false', String.raw`"allow_personal_log\u0069n" = false`, "allow_personal_login = invalid",
    '"broken = false', '"allow_personal_login.extra" junk = true',
  ]) {
    const profile = `[identity]\nallow_personal_login = true\n${key}\n`;
    const result = fixture({ profile }).run(["--unattended"]);
    assert.equal(result.status, 1, key);
    assert.match(result.stdout, /\bbroad\b.*refused/i);
  }
});

test("AC-932-7: a TOML comment with triple quotes does not hide the override", unixOnly, () => {
  const template = readFileSync(new URL("../../.agents/skills/idea/templates/profile.toml", import.meta.url), "utf8");
  const profile = template + '\n# An unrelated comment with """\n[identity]\nallow_personal_login = true\n';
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
