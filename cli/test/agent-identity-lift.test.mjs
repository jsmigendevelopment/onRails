import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { auth, capture, check, fixture, guide } from "./agent-identity-fakes.mjs";
import { fake, safeEnv, unixOnly } from "./helpers.mjs";

const lift = '[identity]\nallow_personal_login = true\nrepository = "acme/project"\n';
const refused = /Unattended start refused on Full/;
const lifted = /The profile lifted the refusal/;
const classic = (login, scopes = "") => auth({ login }, `X-OAuth-Scopes: ${scopes}\r\n`);

function unattended(project) {
  const env = safeEnv(project.env, { cwd: project.dir });
  return capture(process.execPath, [fileURLToPath(check), "--unattended"], project.dir, env);
}

function assertRefused(result) {
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, refused);
  assert.doesNotMatch(result.stdout, lifted);
}

test("AC-1124-1 / TL-1124-01: Full refuses when gh is absent from PATH", unixOnly, () => {
  const project = fixture({ profile: lift });
  project.env.PATH = project.path();
  const result = unattended(project);
  assertRefused(result);
  assert.match(result.stdout, /identity · unknown/);
});

test("AC-1124-2 / TL-1124-14: Full lifts for the owner with repo scope", unixOnly, () => {
  const result = unattended(fixture({ profile: lift, user: classic("aCmE", "repo") }));
  assert.equal(result.status, 0, result.stdout);
  assert.match(result.stdout, /identity · broad/);
  assert.match(result.stdout, lifted);
  assert.match(result.stdout, /Verified repository owner login/);
});

test("AC-1124-3 / TL-1124-07: Full refuses a different login with broad scopes", unixOnly, () => {
  const result = unattended(fixture({ profile: lift, user: classic("aCmE-other", "repo") }));
  assertRefused(result);
  assert.match(result.stdout, /identity · broad/);
  assert.match(result.stdout, /different GitHub account/);
});

test("AC-1124-3 / TL-1124-08: Full refuses a different login with no broad scopes", unixOnly, () => {
  for (const scopes of ["", "read:org"]) {
    const result = unattended(fixture({ profile: lift, user: classic("loop-agent", scopes) }));
    assertRefused(result);
    assert.match(result.stdout, /different GitHub account/);
    assert.match(result.stdout, /No broad scopes were reported/);
  }
});

test("AC-1124-4: an unset lift preserves every Full verdict and exit status", unixOnly, () => {
  for (const [verdict, status, user] of [
    ["narrow", 0, auth({ login: "loop-agent" })],
    ["personal", 1, classic("acme", "public_repo")],
    ["broad", 1, classic("acme", "repo")],
    ["broad", 1, classic("loop-agent", "repo")],
    ["unknown", 1, classic("loop-agent")],
  ]) {
    const result = unattended(fixture({ user }));
    assert.equal(result.status, status);
    const suffix = status === 0 ? "" : `. Unattended start refused on Full. See ${guide}`;
    assert.equal(result.stdout, `GitHub agent identity · ${verdict}${suffix}\n`);
  }
});

for (const [id, name, options] of [
  ["02", "a non-200 API answer", { user: auth({ login: "acme" }, "X-OAuth-Scopes: repo\r\n", "401 Unauthorized") }],
  ["03", "an invalid API login", { user: classic("acme!", "repo") }],
  ["09", "a login with trailing space", { user: classic("acme ", "repo") }],
  ["10", "a Unicode look-alike login", { user: classic("аcme", "repo") }],
]) {
  test(`TL-1124-${id}: Full refuses ${name}`, unixOnly, () => {
    const result = unattended(fixture({ profile: lift, ...options }));
    assertRefused(result);
    assert.match(result.stdout, /Could not verify the repository owner login/);
  });
}

// #1143: an origin that does not match names the origin, not the login it never compared.
for (const [id, name, options] of [
  ["04", "a missing origin remote", { user: classic("acme", "repo"), remote: "" }],
  ["05", "a remote with no owner", { user: classic("acme", "repo"), remote: "https://github.com/project.git" }],
]) {
  test(`TL-1124-${id}: Full refuses ${name}`, unixOnly, () => {
    const result = unattended(fixture({ profile: lift, ...options }));
    assertRefused(result);
    assert.match(result.stdout, /Origin must have one fetch URL and one push URL/);
    assert.doesNotMatch(result.stdout, /owner login/);
  });
}

test("TL-1124-06: Full refuses a PATH mismatch even when the trusted login is the owner", unixOnly, () => {
  const project = fixture({ profile: lift, user: classic("acme", "repo") });
  const checkoutBin = join(project.dir, "bin"), marker = join(project.dir, "gh-ran");
  fake(checkoutBin, "gh", `#!/usr/bin/env node
require("node:fs").writeFileSync(${JSON.stringify(marker)}, "");
process.stdout.write(${JSON.stringify(classic("acme", "repo"))});`, { decoy: true });
  project.env.PATH = project.path(checkoutBin, project.bin);
  const result = unattended(project);
  assertRefused(result);
  assert.match(result.stdout, /first gh on PATH differs from the trusted gh/);
  assert.equal(existsSync(marker), false);
});

for (const [id, value] of [["11", '"true"'], ["12", "1"], ["13", "false"]]) {
  test(`TL-1124-${id}: Full refuses the owner with profile value ${value}`, unixOnly, () => {
    const result = unattended(fixture({ profile: lift.replace("= true", `= ${value}`), user: classic("acme", "repo") }));
    assertRefused(result);
  });
}

for (const [id, scopes, verdict] of [["15", "workflow", "broad"], ["16", "admin:org", "broad"], ["17", "read:org", "personal"], ["18", "", "personal"]]) {
  test(`TL-1124-${id}: Full lifts for the owner with ${scopes || "an empty scopes header"}`, unixOnly, () => {
    const result = unattended(fixture({ profile: lift, user: classic("acme", scopes) }));
    assert.equal(result.status, 0, result.stdout);
    assert.ok(result.stdout.startsWith(`GitHub agent identity · ${verdict}. `));
    assert.match(result.stdout, lifted);
    assert.match(result.stdout, /Verified repository owner login/);
  });
}

test("TL-1124-19: the profile switch keeps the same FYI below Full", unixOnly, () => {
  for (const level of ["hands-on", "recommended", "custom"]) {
    const result = unattended(fixture({ profile: lift, level, user: classic("acme", "repo") }));
    assert.equal(result.status, 0, result.stdout);
    assert.equal(result.stdout, `FYI · GitHub agent identity · broad. See ${guide}\n`);
  }
});

test("TL-1124-20: the lift switch leaves the existing narrow path alone", unixOnly, () => {
  const result = unattended(fixture({ profile: lift, user: auth({ login: "loop-agent" }) }));
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "GitHub agent identity · narrow\n");
});

test("TL-1124-21: an account on another GitHub host cannot establish the owner's login", unixOnly, () => {
  const project = fixture({ profile: lift, user: classic("acme", "repo") });
  fake(project.bin, "gh", `#!/usr/bin/env node
const args = process.argv.slice(2);
const host = args[args.indexOf("--hostname") + 1];
require("node:fs").writeSync(1, host === "github.com" ? ${JSON.stringify(classic("another-user", "repo"))} : ${JSON.stringify(classic("acme", "repo"))});`);
  const result = unattended(project);
  assertRefused(result);
  assert.match(result.stdout, /different GitHub account/);
});
