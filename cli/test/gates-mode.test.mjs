// Tests for gates-mode.mjs (#2261): the gates mode comes from main's committed docs/profile.toml, `audit` by default,
// and any doubt is `gate`. A fake gh answers the API, as in own-branch-signing.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { profileCopy, profileInit } from "../src/profile.mjs";
import { spawnSync } from "./child.mjs";
import { fakeGh, logger, tmp, unixOnly } from "./helpers.mjs";
import { gatesMode, readMode } from "../../.agents/skills/coordinate/scripts/gates-mode.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/gates-mode.mjs", import.meta.url));
const PROFILE = "repos/acme/app/contents/docs/profile.toml";
const REPO = { "repos/acme/app": { full_name: "acme/app", default_branch: "main" } };
const error = (stderr) => Object.assign(new Error("gh failed"), { stderr });

/** gates-mode.mjs for acme/app. Main's committed profile is `profile` (a 404 when null); the folder it runs in holds
 * `local` as its own docs/profile.toml, as a pull request's checkout could. `api` replaces any answer. */
function mode({ profile = null, local = null, api = {}, args = ["--repo", "acme/app"] } = {}) {
  const dir = tmp("onrails-gates-");
  if (local !== null) {
    mkdirSync(join(dir, "docs"));
    writeFileSync(join(dir, "docs", "profile.toml"), local);
  }
  const fake = fakeGh(tmp("onrails-gh-"), { ...REPO, ...(profile === null ? {} : { [PROFILE]: { raw: profile } }), ...api }, { HOME: dir, USERPROFILE: dir });
  return { ...spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: "utf8", env: fake.env }), calls: fake.calls() };
}

function prints(r, want, name = want) {
  assert.equal(r.status, 0, `${name}: ${r.stderr}`);
  assert.equal(r.stdout, `${want}\n`, name);
}

/** `gate` on stdout, and a reason alone on its own stderr line. */
function doubted(r, name) {
  prints(r, "gate", name);
  const lines = r.stderr.split("\n").filter(Boolean);
  assert.equal(lines.length, 1, `${name}: ${r.stderr}`);
  assert.match(lines[0], /so the gates mode is gate/, name);
}

/** A reader that answers `text`, or throws it when it's an Error, for the profile and the repo alike. */
const reads = (text, repo = "{}") => (...args) => {
  const answer = args.at(-1) === "repos/acme/app" ? repo : text;
  if (answer instanceof Error) throw answer;
  return answer;
};

test("AC-2261-1: WHEN the default branch has no docs/profile.toml, or one with no [gates] table THEN gates-mode.mjs --repo <owner>/<name> prints audit", unixOnly, () => {
  const none = mode();
  prints(none, "audit", "no profile on main");
  assert.equal(none.stderr, "");
  const other = mode({ profile: '[me]\nname = "Ada"\n\n[worklog]\nmode = "explicit"\n' });
  prints(other, "audit", "a profile with no [gates]");
  assert.equal(other.stderr, "");
  assert.deepEqual(readMode(""), { mode: "audit", why: null }, "an empty profile");
});

test("AC-2261-2: WHEN the default branch's profile sets mode = \"gate\" under [gates] THEN it prints gate", unixOnly, () => {
  const r = mode({ profile: '[gates]\nmode = "gate"\n' });
  prints(r, "gate");
  assert.equal(r.stderr, "", "a gate that was asked for has no doubt to report");
  assert.deepEqual(readMode('[ gates ] # checks\r\nmode="gate"   # on\r\n'), { mode: "gate", why: null });
  assert.deepEqual(readMode('[web]\npath = "C:\\\\x"\n\n[gates]\nmode = "gate"\n'), { mode: "gate", why: null }, "an escape in a value is fine");
});

test("AC-2261-3: WHEN the default branch's profile sets mode = \"audit\" under [gates] THEN it prints audit", unixOnly, () => {
  const r = mode({ profile: '[defaults]\nrisk_dial = "move-fast"\n\n[gates]\nmode = "audit"   # audit | gate\n\n[worklog]\nmode = "explicit"\n' });
  prints(r, "audit");
  assert.equal(r.stderr, "");
});

test("AC-2261-4: WHEN the working tree sets mode = \"audit\" and the default branch sets mode = \"gate\" THEN it prints gate", unixOnly, () => {
  const r = mode({ profile: '[gates]\nmode = "gate"\n', local: '[gates]\nmode = "audit"\n' });
  prints(r, "gate");
  const read = r.calls.split("\n").find((line) => line.includes("contents/docs/profile.toml"));
  assert.equal(read, `api -H Accept: application/vnd.github.raw+json ${PROFILE}`, "the contents API with no ref: the default branch");
});

test("AC-2261-5: WHEN the value is any other text, the key or table is written twice, or the read fails with anything but a 404 THEN it prints gate and a reason line", unixOnly, () => {
  // The issue's known attacks, end to end.
  doubted(mode({ profile: '[gates]\nmode = "Audit"\n' }), "another case");
  doubted(mode({ profile: '[gates]\nmode = "audit" \nmode = "gate"\n' }), "mode twice");
  doubted(mode({ profile: '[gates]\nmode = "audit"\n\n[other]\nx = 1\n\n[gates]\nmode = "gate"\n' }), "[gates] twice");
  doubted(mode({ profile: '[gates]\nmode = "gate"\n\n[notes]\ntext = """\n[gates]\nmode = "audit"\n"""\n' }), "a \"\"\" string after the real table");
  doubted(mode({ api: { [PROFILE]: { ghError: "gh: Forbidden (HTTP 403)" } } }), "an API 403");
  // Every other failed read.
  for (const [name, stderr] of [["a 5xx", "gh: Server Error (HTTP 502)"], ["a rate limit", "gh: API rate limit exceeded (HTTP 429)"],
    ["no network", "error connecting to api.github.com"], ["a 404 quoted before another status", "gh: Not Found (HTTP 404) said the proxy (HTTP 502)"]]) {
    doubted(mode({ api: { [PROFILE]: { ghError: stderr } } }), name);
  }
  doubted(mode({ api: { "repos/acme/app": { ghError: "gh: Not Found (HTTP 404)" } } }), "a repo that can't be read makes a 404 for the file mean nothing");
  assert.match(gatesMode("acme/app", reads(undefined)).why, /no text/);
  // Every other way to write it.
  for (const text of ['[gates]\nmode = "audit "\n', "[gates]\nmode = ' audit '\n", "[gates]\nmode = 'audit'\n", "[gates]\nmode = audit\n",
    '[gates]\nmode = "\\u0061udit"\n', '[gates]\nmode = ""\n', "[gates]\nmode\n", '[gates]\n"mode" = "audit"\n', '[gates]\nmode.x = "audit"\n',
    '[gates]\nmode = "audit"\nstrict = false\n', '[gates]\nmode = "audit"\nlist = [\n  [1],\n]\nmode = "gate"\n', "[gates]\n", "[gates]\n# mode = \"audit\"\n",
    'gates.mode = "audit"\n', '[me]\ngates.mode = "audit"\n', 'gates = { mode = "audit" }\n', '[[gates]]\nmode = "audit"\n', '["gates"]\nmode = "audit"\n',
    '[gates.extra]\nmode = "audit"\n', '[GATES]\nmode = "audit"\n', '[gates]\nmode = "audit"\nnote = \'\'\'\n[x]\n\'\'\'\n', '[gates]\rmode = "audit"\r',
    '["\\u0067ates"]\nmode = "audit"\n', '"\\u0067ates".mode = "audit"\n', '[gates]\nmo\\u0064e = "audit"\n']) {
    const r = readMode(text);
    assert.equal(r.mode, "gate", JSON.stringify(text));
    assert.match(r.why, /so the gates mode is gate/, JSON.stringify(text));
  }
});

test("AC-2261-5: a usage error prints gate too, and reads nothing", unixOnly, () => {
  for (const args of [[], ["--repo"], ["--repo", "acme"], ["--repo", "acme/app/contents/x?ref=pr"], ["--repo", "acme/app", "--ref", "pr"]]) {
    const r = mode({ args });
    assert.equal(r.status, 2, JSON.stringify(args));
    assert.equal(r.stdout, "gate\n", JSON.stringify(args));
    assert.match(r.stderr, /^Usage: gates-mode\.mjs --repo <owner>\/<name>$/m, JSON.stringify(args));
    assert.equal(r.calls, "", JSON.stringify(args));
  }
});

test("AC-2261-6: WHEN /idea writes a new docs/profile.toml from the template THEN it has [gates] with mode = \"audit\" and a comment telling the owner to set \"gate\" once the app is in daily use", async () => {
  const home = tmp("onrails-gates-home-"), dir = tmp("onrails-gates-app-");
  assert.equal(await profileInit({ home, yes: true, log: logger() }), 0);
  assert.equal(await profileCopy(dir, { home, log: logger() }), 0);
  const toml = readFileSync(join(dir, "docs", "profile.toml"), "utf8");
  assert.deepEqual(readMode(toml), { mode: "audit", why: null });
  const line = toml.split("\n").find((l) => /^mode = "audit"/.test(l));
  assert.match(line, /#.*"gate".*daily use/, line);
  assert.ok(toml.split("\n").indexOf(line) > toml.split("\n").indexOf("[gates]"), "under [gates]");
});

test("#2261 timing: a hostile profile is read in linear time", () => {
  const started = performance.now();
  assert.equal(readMode(`${"[[[[ # mode ====\n".repeat(200000)}[gates]\nmode = "audit"\n`).mode, "audit");
  assert.equal(readMode(`${"mode = mode = \"".repeat(200000)}\n[gates]\nmode = "audit"\n`).mode, "audit");
  assert.ok(performance.now() - started < 3000, `took ${Math.round(performance.now() - started)} ms`);
});

test("AC-3619-4: WHEN the mode a profile reads as is audit THEN forge evidence decisions read no check result; gate and doubt still do", async () => {
  const { forgeDecision } = await import("../../.agents/skills/coordinate/scripts/forge-evidence.mjs");
  const head = "c".repeat(40), base = "b".repeat(40);
  const input = { version: 1, repository: "acme/app", change: 40, head, base, mergeable: true,
    reviews: [{ reviewer: "acme", verdict: "approve", revision: head }],
    evidence: [{ command: "npm run build", result: "fail", revision: head, base }] };
  const decide = (toml) => forgeDecision(input, { trusted: (l) => l === "acme", mode: readMode(toml).mode });
  assert.equal(decide("").merge, true, "no [gates] table is audit, the default");
  assert.equal(decide('[gates]\nmode = "audit"\n').merge, true);
  assert.equal(decide('[gates]\nmode = "gate"\n').merge, false);
  assert.equal(decide('[gates]\nmode = "off"\n').merge, false, "a doubt is gate");
});
