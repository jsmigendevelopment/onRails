// Tests for gates-mode.mjs's inputs (#2295): a repo segment of dots alone is refused before any API call, and a
// profile body that is empty or isn't TOML is `gate`, never the `audit` default. A fake gh answers the API, as in
// gates-mode.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { fakeGh, tmp, unixOnly } from "./helpers.mjs";
import { gatesMode, readMode } from "../../.agents/skills/coordinate/scripts/gates-mode.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/gates-mode.mjs", import.meta.url));
const ROOT = new URL("../../", import.meta.url);
const profileAt = (repo) => `repos/${repo}/contents/docs/profile.toml`;
const notFound = { ghError: "gh: Not Found (HTTP 404)" };

/** gates-mode.mjs --repo `repo`, with gh answering `api`; the env is the fake's, made by safeEnv. */
function run(repo, api) {
  const dir = tmp("onrails-gates-input-");
  const fake = fakeGh(tmp("onrails-gh-"), api, { HOME: dir, USERPROFILE: dir });
  return { ...spawnSync(process.execPath, [SCRIPT, "--repo", repo], { cwd: dir, encoding: "utf8", env: fake.env }), calls: fake.calls() };
}

/** gates-mode.mjs for acme/app, whose default branch has `body` as docs/profile.toml. */
const withProfile = (body) => run("acme/app", { "repos/acme/app": { full_name: "acme/app" }, [profileAt("acme/app")]: { raw: body } });

/** `gate` on stdout, and one reason line on stderr. */
function doubted(r, name) {
  assert.equal(r.stdout, "gate\n", `${name}: ${r.stderr}`);
  const lines = r.stderr.split("\n").filter(Boolean);
  assert.equal(lines.length, 1, `${name}: ${r.stderr}`);
}

/** A reader that answers like a repo with no profile, and logs each call: gatesMode catches what a reader throws. */
function logged() {
  const calls = [];
  const read = (...args) => {
    calls.push(args.join(" "));
    if (args.at(-1).endsWith("/contents/docs/profile.toml")) throw Object.assign(new Error("gh failed"), { stderr: notFound.ghError });
    return "{}";
  };
  return { read, calls };
}

test("AC-2295-1: WHEN --repo has a segment made only of dots THEN it prints gate with a reason and makes no API call", unixOnly, () => {
  for (const repo of ["../..", "./x", "a/..", "acme/.", "./.", ".../app", "acme/...."]) {
    // Were it called, this gh would read every repo and find no profile: the `audit` default.
    const parent = repo.split("/")[0];
    const r = run(repo, { [`repos/${repo}`]: { full_name: repo }, [`repos/${parent}`]: { full_name: parent }, [profileAt(repo)]: notFound });
    doubted(r, repo);
    assert.equal(r.calls, "", `${repo}: no API call`);
  }
});

test("AC-2295-1: gatesMode itself refuses a segment of dots, with a reason, before it reads anything", () => {
  for (const repo of ["../..", "./x", "a/..", "..", "acme/app/..", "", undefined]) {
    const { read, calls } = logged();
    const r = gatesMode(repo, read);
    assert.equal(r.mode, "gate", String(repo));
    assert.match(r.why, /so the gates mode is gate/, String(repo));
    assert.deepEqual(calls, [], `${repo}: no API call`);
  }
});

test("#2295: a name with dots and other characters is still a repo, and is read", unixOnly, () => {
  for (const repo of ["acme/.github", "a.b/c..d", "acme/.app"]) {
    const r = run(repo, { [`repos/${repo}`]: { full_name: repo }, [profileAt(repo)]: notFound });
    assert.equal(r.stdout, "audit\n", `${repo}: ${r.stderr}`);
    assert.match(r.calls, new RegExp(`contents/docs/profile\\.toml`), repo);
  }
});

test("AC-2295-2: WHEN the profile request answers 200 with an empty body or with text that isn't TOML THEN it prints gate", unixOnly, () => {
  const bodies = {
    "an empty body": "",
    "only blank lines": "\n  \n\t\r\n",
    "an HTML page": "<!DOCTYPE html>\n<html><head><meta charset=\"utf-8\"></head><body>Sign in</body></html>\n",
    "the contents API's JSON": '{"name":"profile.toml","encoding":"base64","content":"W2dhdGVzXQptb2RlID0gImdhdGUiCg=="}',
    "pretty JSON": '{\n  "message": "Moved Permanently",\n  "url": "https://api.github.com/x"\n}\n',
    "plain words": "Service temporarily unavailable\n",
    "a key with no value": "[me]\nname =\n",
    "an array that never closes": '[web]\navoid = [\n  "x",\n',
    "a bracket closed twice": "[web]\navoid = []]\n",
    "a string that never closes": '[me]\nname = "Ada\n',
    "a control character": "[me]\nname = \"Ada\"\u0000\n",
    "a bare carriage return": '[me]\rname = "Ada"\n',
    "a table header with junk after it": "[me] x\n",
    "a byte-order mark": '﻿[me]\nname = "Ada"\n',
    "a line separator, which isn't TOML's whitespace": '[me]\n \nname = "Ada"\n',
  };
  for (const [name, body] of Object.entries(bodies)) {
    doubted(withProfile(body), name);
    assert.equal(gatesMode("acme/app", () => body).mode, "gate", name);
  }
});

test("#2295 timing: a long hostile line is checked in linear time", () => {
  const started = performance.now();
  for (const line of ["a.".repeat(200000), `[${"a . ".repeat(100000)}`, '"'.repeat(400000), "[".repeat(400000), `${" ".repeat(400000)}x`, `[${"a".repeat(400000)}`]) {
    assert.equal(gatesMode("acme/app", () => `${line}\n`).mode, "gate", line.slice(0, 20));
  }
  assert.ok(performance.now() - started < 3000, `took ${Math.round(performance.now() - started)} ms`);
});

test("#2295: TOML a profile really holds still reads as before", () => {
  const profiles = {
    "only comments": "# nothing yet\n",
    "a multi-line array with comments": '[web]\navoid = [\n  "a", # the first\n  ["b", "c"],\n  { x = 1 },\n]\n',
    "a # inside a string": '[design]\naccent = "#fff" # a colour\nlabel = \'a # b\'\n',
    "CRLF line ends": '[me]\r\nname = "Ada"\r\n',
    "dotted and quoted keys": '[me.signature]\n"a b".c = 1\nx.y = true\n[[accounts]]\nname = "z"\n',
  };
  for (const [name, text] of Object.entries(profiles)) assert.deepEqual(gatesMode("acme/app", () => text), { mode: "audit", why: null }, name);
  for (const path of ["docs/profile.toml", ".agents/skills/idea/templates/profile.toml"]) {
    const text = readFileSync(new URL(path, ROOT), "utf8");
    assert.deepEqual(gatesMode("acme/app", () => text), readMode(text), path);
  }
});
