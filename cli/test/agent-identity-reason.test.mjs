import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { auth, capture, check, fixture, guide } from "./agent-identity-fakes.mjs";
import { safeEnv, unixOnly } from "./helpers.mjs";

const lift = "[identity]\nallow_personal_login = true\n";
const scoped = `${lift}repository = "acme/project"\n`;
const broad = (login) => auth({ login }, "X-OAuth-Scopes: repo\r\n");
const refusal = (verdict, detail) => `GitHub agent identity · ${verdict}. Unattended start refused on Full. ${detail}See ${guide}\n`;
const invalid = "`repository` under [identity] must be a GitHub `owner/name`. ";
const addKey = 'Add `repository = "<owner>/<name>"` under [identity] to scope the lift. ';
const originOnly = "Origin must have one fetch URL and one push URL for the configured GitHub repository. ";

function unattended(options) {
  const project = fixture(options);
  return capture(process.execPath, [fileURLToPath(check), "--unattended"], project.dir, safeEnv(project.env, { cwd: project.dir }));
}

for (const [label, value] of [
  ["a dot name", '"acme/."'],
  ["a leading hyphen owner", '"-acme/project"'],
  ["a trailing space", '"acme/project "'],
  ["a third segment", '"acme/project/extra"'],
  ["a URL", '"https://github.com/acme/project"'],
  ["an array", '["acme/project"]'],
  ["a marker and an escape sequence", String.raw`"SECRET-MARKER\u001b[31m/x"`],
]) {
  test(`AC-1143-1: WHEN repository is ${label} THEN Full refuses and says the value is invalid without printing it`, unixOnly, () => {
    const result = unattended({ profile: `${lift}repository = ${value}\n`, user: broad("acme") });
    assert.deepEqual(result, { status: 1, stderr: "", stdout: refusal("broad", invalid) });
    assert.doesNotMatch(result.stdout, /SECRET-MARKER|\u001b|acme\/|github\.com\/acme/);
  });
}

for (const [label, options] of [
  ["origin is missing", { remote: "" }],
  ["origin has no owner", { remote: "https://github.com/project.git" }],
]) {
  test(`AC-1143-2: WHEN ${label} THEN Full refuses with the origin sentence only`, unixOnly, () => {
    const result = unattended({ profile: scoped, user: broad("acme"), ...options });
    assert.deepEqual(result, { status: 1, stderr: "", stdout: refusal("broad", originOnly) });
  });
}

test("AC-1143-3: WHEN the lift applies or the key is absent THEN the lines are unchanged", unixOnly, () => {
  assert.deepEqual(unattended({ profile: scoped, user: broad("acme") }), {
    status: 0, stderr: "",
    stdout: `GitHub agent identity · broad. The profile lifted the refusal ([identity] allow_personal_login = true). Verified repository owner login. See ${guide}\n`,
  });
  for (const profile of [lift, `${lift}[other]\nrepository = "acme/."\n`, `${lift}# repository = "acme/."\n`]) {
    assert.deepEqual(unattended({ profile, user: broad("acme") }), { status: 1, stderr: "", stdout: refusal("broad", addKey) });
  }
  // A matching origin with a login that cannot be verified still names the login.
  assert.deepEqual(unattended({ profile: scoped, user: auth({ login: "acme" }, "", "401 Unauthorized") }), {
    status: 1, stderr: "", stdout: refusal("unknown", "Could not verify the repository owner login. "),
  });
  // Without the lift, an invalid value adds no sentence.
  assert.deepEqual(unattended({ profile: '[identity]\nrepository = "acme/."\n', user: broad("acme") }), {
    status: 1, stderr: "", stdout: `GitHub agent identity · broad. Unattended start refused on Full. See ${guide}\n`,
  });
});
