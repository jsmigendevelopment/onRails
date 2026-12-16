// Tests for `onrails versions` (#1786): each repo's kit version from its .onrails.json over REST, against --min.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { fakeGh, put, safeEnv, tmp, unixOnly } from "./helpers.mjs";

const CLI = fileURLToPath(new URL("../bin/cli.mjs", import.meta.url));
const file = (repo) => `repos/${repo}/contents/.onrails.json`;
const manifest = (kitVersion) => ({ raw: JSON.stringify({ kitVersion, core: {} }) });

// Runs the CLI with a fake gh that answers `api`, from a folder outside any checkout, with HOME in another temp folder.
function run(args, api = {}, { config } = {}) {
  const home = tmp("onrails-home-");
  if (config !== undefined) put(home, ".onrails/config.toml", config);
  const cwd = tmp("onrails-cwd-");
  const gh = fakeGh(tmp("onrails-gh-"), api, { HOME: home, USERPROFILE: home }, { cwd });
  const r = spawnSync(process.execPath, [CLI, "versions", ...args], { encoding: "utf8", env: gh.env, cwd });
  return { ...r, calls: gh.calls() };
}

test("AC-1786-1: WHEN every repo's kitVersion is at or above --min THEN it exits 0", unixOnly, () => {
  const r = run(["--repos", "owner/a,owner/b", "--min", "0.8.2"], { [file("owner/a")]: manifest("0.8.2"), [file("owner/b")]: manifest("0.10.0") });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "owner/a 0.8.2 ok\nowner/b 0.10.0 ok\n");
  assert.match(r.calls, /^api .*repos\/owner\/a\/contents\/\.onrails\.json$/m);
});

test("AC-1786-2: WHEN one repo is below --min THEN it prints behind for it and exits 1", unixOnly, () => {
  const r = run(["--repos", "owner/a,owner/b", "--min", "0.8.2"], { [file("owner/a")]: manifest("0.8.2"), [file("owner/b")]: manifest("0.8.1") });
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.stdout, "owner/a 0.8.2 ok\nowner/b 0.8.1 behind\n");
});

test("AC-1786-3: WHEN a repo has no .onrails.json or can't be read THEN it prints unknown with the reason and exits 1", unixOnly, () => {
  const api = {
    [file("owner/a")]: manifest("0.8.2"),
    [file("owner/d")]: { raw: "not json" },
    [file("owner/e")]: { raw: JSON.stringify({ core: {} }) },
  };
  const r = run(["--repos", "owner/a,owner/c,owner/d,owner/e", "--min", "0.8.2"], api);
  assert.equal(r.status, 1, r.stderr);
  const lines = r.stdout.trimEnd().split("\n");
  assert.equal(lines[0], "owner/a 0.8.2 ok");
  assert.match(lines[1], /^owner\/c unknown \(no \.onrails\.json, or no access: gh: Not Found \(HTTP 404\)\)$/);
  assert.equal(lines[2], "owner/d unknown (.onrails.json is not JSON)");
  assert.equal(lines[3], "owner/e unknown (.onrails.json has no x.y.z kitVersion)");
});

// The CLI starts from this run's node by its absolute path, so an empty PATH can hide gh and still start it.
test("AC-1887-1: WHEN `onrails versions --repos owner/a,bad --min 0.8.2` runs with no gh on PATH THEN it prints unknown with the reason and exits 1", unixOnly, () => {
  const home = tmp("onrails-home-");
  const cwd = tmp("onrails-cwd-");
  const env = safeEnv({ HOME: home, USERPROFILE: home, PATH: tmp("onrails-empty-") }, { cwd });
  const r = spawnSync(process.execPath, [CLI, "versions", "--repos", "owner/a,bad", "--min", "0.8.2"], { encoding: "utf8", env, cwd });
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.stdout, "owner/a unknown (gh isn't on your PATH)\nbad unknown (not owner/repo)\n");
  assert.equal(r.stderr, "");
});

test("AC-1786-4: WHEN no repo list is given and no [family] repos is set THEN it exits 2 with usage", unixOnly, () => {
  for (const config of [undefined, "[family]\n", "[updates]\ncheck = \"daily\"\n"]) {
    const r = run(["--min", "0.8.2"], {}, { config });
    assert.equal(r.status, 2, r.stdout);
    assert.match(r.stderr, /Usage: npx onrails versions --min <x\.y\.z>/);
    assert.equal(r.stdout, "");
    assert.equal(r.calls, "");
  }
});

test("[family] repos in ~/.onrails/config.toml is the list when --repos is left out", unixOnly, () => {
  const r = run(["--min", "0.8.2"], { [file("owner/a")]: manifest("0.9.0") }, { config: "[family]\nrepos = [\"owner/a\"]\n" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "owner/a 0.9.0 ok\n");
});

test("a missing or malformed --min, or an unknown option, exits 2 with usage and asks GitHub nothing", unixOnly, () => {
  for (const args of [["--repos", "owner/a"], ["--repos", "owner/a", "--min", "0.8"], ["--repos", "owner/a", "--min", "0.8.2", "--all"]]) {
    const r = run(args, { [file("owner/a")]: manifest("0.8.2") });
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.stderr, /Usage: npx onrails versions/);
    assert.equal(r.calls, "");
  }
});
