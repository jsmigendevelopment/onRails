import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { auth, capture, check, fixture, guide } from "./agent-identity-fakes.mjs";
import { safeEnv, tmp, unixOnly } from "./helpers.mjs";

const lift = "[identity]\nallow_personal_login = true\n";
const scoped = `${lift}repository = "acme/project"\n`;
const broad = (login) => auth({ login }, "X-OAuth-Scopes: repo\r\n");
const lifted = /The profile lifted the refusal/;
function unattended(options) {
  const project = fixture(options);
  return run(project.dir, safeEnv(project.env, { cwd: project.dir }));
}

const run = (dir, env) => capture(process.execPath, [fileURLToPath(check), "--unattended"], dir, env);

function assertRefused(result) {
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /Unattended start refused on Full/);
  assert.doesNotMatch(result.stdout, lifted);
}

test("AC-1140-2 / TL-1140-01: a fork owner cannot use the inherited lift", unixOnly, () => {
  const result = unattended({ profile: scoped, remote: "https://github.com/fork-owner/project.git", user: broad("fork-owner") });
  assert.match(result.stdout, /identity · broad/);
  assertRefused(result);
});

for (const [form, remote] of [
  ["HTTPS with .git", "https://github.com/acme/project.git"],
  ["HTTPS without .git and with mixed case", "https://GitHub.Com/AcMe/PrOjEcT"],
  ["HTTPS with user info", "https://git@github.com/acme/project.git"],
  ["SSH with .git", "ssh://git@github.com:22/acme/project.git"],
  ["SSH without .git", "ssh://git@github.com/acme/project"],
  ["scp with .git", "git@github.com:acme/project.git"],
  ["scp without .git", "git@github.com:acme/project"],
  ["scp with an absolute path", "github.com:/acme/project.git"],
]) {
  test(`AC-1140-1: the owner can lift the refusal with ${form}`, unixOnly, () => {
    const result = unattended({ profile: scoped, remote, user: broad("ACME") });
    assert.equal(result.status, 0, result.stdout);
    assert.match(result.stdout, lifted);
    assert.match(result.stdout, /Verified repository owner login/);
  });
}

test("AC-1140-3: a lift without a repository refuses and says to add repository", unixOnly, () => {
  const result = unattended({ profile: lift });
  assertRefused(result);
  assert.match(result.stdout, /Add `repository = "<owner>\/<name>"`/);
});

const origin = "https://github.com/acme/project.git";
for (const [id, label, options] of [
  ["02", "a look-alike owner", { remote: "https://github.com/acme-x/project.git", user: broad("acme-x") }],
  ["03", "a Unicode look-alike owner", { remote: "https://github.com/аcme/project.git" }],
  ["04", "a Unicode look-alike name", { remote: "https://github.com/acme/prоject.git" }],
  ["05", "a renamed repository", { remote: "https://github.com/acme/project-x.git" }],
  ["06", "a .git.evil suffix", { remote: "https://github.com/acme/project.git.evil" }],
  ["07", "a mirror on another host", { remote: "https://git.example/acme/project.git" }],
  ["08", "a look-alike host", { remote: "https://github.com.example/acme/project.git" }],
  ["09", "an SSH remote for a different repository", { remote: "ssh://git@github.com:22/acme/project-x.git" }],
  ["10", "an scp remote for a fork", { remote: "git@github.com:fork-owner/project.git", user: broad("fork-owner") }],
  ["11", "GitHub in user info on another host", { remote: "https://github.com@git.example/acme/project.git" }],
  ["12", "an https remote with user info for another repository", { remote: "https://git@github.com/acme/project-x.git" }],
  ["13", "a missing origin", { remote: "" }],
  ["14", "multiple origin URLs", { originUrls: [origin, "https://github.com/acme/project-x.git"] }],
  ["15", "a separate push URL for another repository", { pushUrls: ["git@github.com:acme/project-x.git"] }],
  ["16", "multiple push URLs", { pushUrls: [origin, "https://github.com/acme/project-x.git"] }],
  ["17", "a dot segment in the repository path", { remote: "https://github.com/acme/project-x/../project.git" }],
  ["18", "a second .git suffix", { remote: "https://github.com/acme/project.git.git" }],
]) {
  test(`AC-1140-4 / TL-1140-${id}: Full refuses ${label}`, unixOnly, () => {
    assertRefused(unattended({ profile: scoped, ...options }));
  });
}

for (const [id, label, profile] of [
  ["19", "a repository slug with a third segment", `${lift}repository = "acme/project/extra"\n`],
  ["20", "a repository URL in place of a slug", `${lift}repository = "https://github.com/acme/project"\n`],
  ["21", "an array in place of a string", `${lift}repository = ["acme/project"]\n`],
  ["22", "an escaped duplicate TOML key", `${scoped}${String.raw`"repositor\u0079" = "acme/project-x"`}\n`],
  ["23", "a repository key in an unrelated table", `${lift}[other]\nrepository = "acme/project"\n`],
  ["24", "a repository key inside a comment", `${lift}# repository = "acme/project"\n`],
  ["25", "a multiline string masquerading as a repository slug", `${lift}repository = """acme/project"""\n`],
]) {
  test(`AC-1140-4 / TL-1140-${id}: Full refuses ${label}`, unixOnly, () => {
    assertRefused(unattended({ profile }));
  });
}

test("AC-1140-1: reads the repository from the strict TOML parser", unixOnly, () => {
  const profile = `${lift}'repository' = "ACME${String.raw`\u002f`}project" # the origin\n`;
  const result = unattended({ profile });
  assert.equal(result.status, 0, result.stdout);
  assert.match(result.stdout, lifted);
});

test("TL-1140-26: real Git origin URL rewriting to another repository refuses", unixOnly, () => {
  const config = join(tmp(), "gitconfig");
  const project = fixture({ profile: scoped, extraEnv: { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: "1" } });
  rmSync(join(project.bin, "git"));
  const { PATH: _path, ...overrides } = project.env;
  const env = safeEnv(overrides, { bins: [project.bin], cwd: project.dir });
  const git = (...args) => {
    const result = capture("git", args, project.dir, env);
    assert.equal(result.status, 0, result.stderr);
  };
  git("init", "--quiet", "--template=");
  git("remote", "add", "origin", origin);
  assert.match(run(project.dir, env).stdout, lifted);
  git("config", "--local", "url.https://github.com/acme/project-x.git.pushInsteadOf", origin);
  assertRefused(run(project.dir, env));
});

test("AC-1140-5: an unset lift preserves each verdict and exit status", unixOnly, () => {
  const profile = '[identity]\nrepository = "acme/project"\n';
  for (const [verdict, user] of [
    ["narrow", auth({ login: "loop-agent" })],
    ["personal", auth({ login: "acme" }, "X-OAuth-Scopes: public_repo\r\n")],
    ["broad", broad("acme")],
    ["unknown", auth({ login: "loop-agent" }, "X-OAuth-Scopes: \r\n")],
  ]) {
    const label = `GitHub agent identity · ${verdict}`;
    const narrow = verdict === "narrow";
    assert.deepEqual(unattended({ profile, user }), {
      status: narrow ? 0 : 1, stderr: "",
      stdout: `${label}${narrow ? "" : `. Unattended start refused on Full. See ${guide}`}\n`,
    });
    assert.deepEqual(unattended({ profile, user, level: "recommended" }), {
      status: 0, stderr: "",
      stdout: narrow ? `${label}\n` : `FYI · ${label}. See ${guide}\n`,
    });
  }
});
