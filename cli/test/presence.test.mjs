// Presence (#50): worklog.mjs keeps ~/.onrails/presence.json, adds the /afk rules and a
// staleness rule, and hands the skills the Presence tab row for the Google Sheet board.
// The sheet itself goes through the connector, so these tests pass its row in as JSON.
import { test } from "node:test";
import assert from "node:assert/strict";
import { basename, dirname, join } from "node:path";
import { spawnSync } from "./child.mjs";
import { fileURLToPath } from "node:url";
import { mkdirSync, symlinkSync } from "node:fs";
import { put, read, safeEnv, tmp } from "./helpers.mjs";

const WORKLOG = fileURLToPath(new URL("../../.agents/skills/afk/scripts/worklog.mjs", import.meta.url));
const presence = (home, ...args) => {
  const r = spawnSync(process.execPath, [WORKLOG, "presence", ...args], { encoding: "utf8", cwd: tmp(), env: safeEnv({ HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: "" }) });
  return JSON.parse(r.stdout);
};
const hoursAgo = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const row = (status, since, until = "") => JSON.stringify([["Status", "Since (UTC)", "Until (UTC)", "May merge", "Pings", "Machine"], [status, since, until, "", "", "laptop"]]);

test("presence afk records the hard stop and the rules, and the sheet row holds nothing else", () => {
  const home = tmp();
  const until = new Date(Date.now() + 8 * 3600e3).toISOString();
  const p = presence(home, "afk", "night", "on", "the", "billing", "page", "--until", until, "--merge", "normal lane", "--pings", "critical only");
  assert.equal(p.status, "away");
  assert.equal(p.until, until);
  assert.deepEqual(p.rules, { merge: "normal lane", pings: "critical only" });
  assert.equal(p.note, "night on the billing page");
  assert.match(read(home, ".onrails/presence.json"), /"until"/);

  const sheet = presence(home, "sheet");
  assert.equal(sheet.range, "Presence!A1:F2");
  assert.deepEqual(sheet.values[0], ["Status", "Since (UTC)", "Until (UTC)", "May merge", "Pings", "Machine"]);
  assert.deepEqual(sheet.values[1].slice(0, 5), ["away", p.since, until, "normal lane", "critical only"]);
  assert.doesNotMatch(JSON.stringify(sheet), /billing|night/);
});

test("presence reads local first, then the sheet's copy, and says which it used", () => {
  const empty = tmp();
  assert.equal(presence(empty).source, "default");
  const fromSheet = presence(empty, "--shared", row("away", hoursAgo(1)));
  assert.equal(fromSheet.source, "sheet");
  assert.equal(fromSheet.status, "away");
  assert.equal(fromSheet.machine, "laptop");

  const home = tmp();
  put(home, ".onrails/presence.json", JSON.stringify({ status: "here", since: hoursAgo(2) }));
  assert.equal(presence(home, "--shared", row("away", hoursAgo(1))).source, "sheet");
  const local = presence(home, "--shared", row("away", hoursAgo(3)));
  assert.equal(local.source, "local");
  assert.equal(local.status, "here");
  assert.equal(presence(home, "--shared", "not json").source, "local");
});

test("an away past its hard stop, or older than 24 hours, counts as unknown", () => {
  const home = tmp();
  put(home, ".onrails/presence.json", JSON.stringify({ status: "away", since: hoursAgo(2), until: hoursAgo(1) }));
  assert.equal(presence(home).status, "unknown");
  assert.equal(presence(home).stale, true);

  put(home, ".onrails/presence.json", JSON.stringify({ status: "away", since: hoursAgo(25) }));
  assert.equal(presence(home).status, "unknown");
  assert.equal(presence(tmp(), "--shared", row("away", hoursAgo(25))).status, "unknown");

  put(home, ".onrails/presence.json", JSON.stringify({ status: "away", since: hoursAgo(2), until: new Date(Date.now() + 3600e3).toISOString() }));
  assert.equal(presence(home).status, "away");
});

test("an open-ended away (Full automation, no hard stop) never goes stale; a hard stop still wins", () => {
  const home = tmp();
  assert.equal(presence(home, "afk", "weekend", "--open-ended").openEnded, true);
  put(home, ".onrails/presence.json", JSON.stringify({ status: "away", since: hoursAgo(60), openEnded: true }));
  assert.equal(presence(home).status, "away");
  assert.equal(presence(tmp(), "afk", "night", "--open-ended", "--until", new Date(Date.now() + 3600e3).toISOString()).openEnded, undefined);
});

test("presence back clears a stale away and flags it for the report", () => {
  const home = tmp();
  put(home, ".onrails/presence.json", JSON.stringify({ status: "away", since: hoursAgo(30) }));
  const back = presence(home, "back");
  assert.equal(back.status, "here");
  assert.equal(back.staleAway, true);
  assert.equal(presence(home, "sheet").values[1][0], "here");

  const fresh = tmp();
  presence(fresh, "afk", "lunch");
  assert.equal(presence(fresh, "back").staleAway, undefined);
});

test("AC-1175-1: active logs activity and preserves the away record", () => {
  const until = new Date(Date.now() + 3600e3).toISOString();
  for (const flags of [["--until", until], ["--open-ended"]]) {
    const home = tmp();
    const cwd = tmp();
    presence(home, "afk", "night", ...flags, "--merge", "normal lane", "--pings", "critical only");
    const before = read(home, ".onrails/presence.json");
    assert.equal(JSON.parse(before).status, "away");
    put(cwd, "docs/profile.toml", "[worklog]\nenabled = true\n");

    const env = safeEnv({
      HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: "", GIT_CEILING_DIRECTORIES: dirname(cwd),
      GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined, GIT_COMMON_DIR: undefined,
    });
    const active = spawnSync(process.execPath, [WORKLOG, "active"], { cwd, env, encoding: "utf8" });
    assert.ifError(active.error);
    assert.equal(active.status, 0, active.stderr);
    assert.equal(read(home, ".onrails/presence.json"), before);
    assert.equal(JSON.parse(read(home, `.onrails/worklog/${basename(cwd)}.jsonl`)).event, "active");
  }
});

test("AC-1175-1: active test passes with Git variables from another checkout", () => {
  const checkout = tmp();
  const env = safeEnv({
    NODE_TEST_CONTEXT: undefined, GIT_DIR: join(checkout, ".git"), GIT_WORK_TREE: checkout,
    GIT_INDEX_FILE: undefined, GIT_COMMON_DIR: undefined,
  });
  const init = spawnSync("git", ["init", "--quiet", "--template="], { cwd: checkout, env, encoding: "utf8", timeout: 15_000 });
  assert.ifError(init.error);
  assert.equal(init.status, 0, init.stderr);

  const args = ["--test-reporter=tap", "--test-name-pattern=^AC-1175-1: active logs activity", fileURLToPath(import.meta.url)];
  const result = spawnSync(process.execPath, args, { env, encoding: "utf8", timeout: 15_000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /^ok \d+ - AC-1175-1: active logs activity and preserves the away record$/m);
});

test("AC-1175-2: presence back records the return after an away", () => {
  const home = tmp();
  assert.equal(presence(home, "afk", "lunch").status, "away");

  const back = presence(home, "back");
  assert.equal(back.status, "here");
  assert.ok(Number.isFinite(Date.parse(back.returnedAt)));
  const saved = JSON.parse(read(home, ".onrails/presence.json"));
  assert.equal(saved.status, "here");
  assert.equal(saved.returnedAt, back.returnedAt);
});

// Runs `worklog.mjs active` in a project with the worklog on; returns the home folder and the result.
function activeIn(home) {
  const cwd = tmp();
  put(cwd, "docs/profile.toml", "[worklog]\nenabled = true\n");
  const env = safeEnv({
    HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: "", GIT_CEILING_DIRECTORIES: dirname(cwd),
    GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined, GIT_COMMON_DIR: undefined,
  });
  const r = spawnSync(process.execPath, [WORKLOG, "active"], { cwd, env, encoding: "utf8" });
  assert.ifError(r.error);
  return { cwd, r };
}

test("AC-1191-1: a worklog file linked to presence.json is never written, and active exits 0 with a warning", { skip: process.platform === "win32" ? "symlinks need privileges" : false }, () => {
  const home = tmp();
  const cwd = tmp();
  put(home, ".onrails/presence.json", JSON.stringify({ status: "away", since: hoursAgo(1), openEnded: true }) + "\n");
  const before = read(home, ".onrails/presence.json");
  mkdirSync(join(home, ".onrails/worklog"), { recursive: true });
  symlinkSync(join(home, ".onrails/presence.json"), join(home, ".onrails/worklog", `${basename(cwd)}.jsonl`));
  put(cwd, "docs/profile.toml", "[worklog]\nenabled = true\n");
  const env = safeEnv({
    HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: "", GIT_CEILING_DIRECTORIES: dirname(cwd),
    GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined, GIT_COMMON_DIR: undefined,
  });
  const r = spawnSync(process.execPath, [WORKLOG, "active"], { cwd, env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read(home, ".onrails/presence.json"), before);
  assert.match(r.stderr, /^worklog: not writing, .* is a link\n$/);
});

test("AC-1191-2: a regular worklog file gets the heartbeat appended as before (a guard: passes on main too)", () => {
  const home = tmp();
  const { cwd, r } = activeIn(home);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "");
  const lines = read(home, `.onrails/worklog/${basename(cwd)}.jsonl`).trim().split("\n");
  assert.equal(lines.length, 1);
  assert.equal(JSON.parse(lines[0]).event, "active");
});
