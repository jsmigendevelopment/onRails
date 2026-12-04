// Layered settings (#1457, child of #124): every key resolves one at a time across the kit's profile template, your
// ~/.onrails/profile.toml and the project's docs/profile.toml, and `config show --resolved` and `profile show` print
// each resolved value with its layer. Every fixture is a temp HOME and a temp project, so the real ~/.onrails/ is never read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const CLI = fileURLToPath(new URL("../bin/cli.mjs", import.meta.url));

/** A temp HOME and project; `personal` and `project` are the text of each profile (undefined: no file). */
function setup({ personal, project } = {}) {
  const home = tmp("onrails-resolve-home-");
  const dir = tmp("onrails-resolve-app-");
  if (personal !== undefined) put(home, ".onrails/profile.toml", personal);
  if (project !== undefined) put(dir, "docs/profile.toml", project);
  return { home, dir };
}

/** Runs the real CLI in the project folder, with HOME pointing at the temp folder. */
function cli(args, { home, dir }) {
  const env = safeEnv({ HOME: home, USERPROFILE: home });
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env, cwd: dir });
}

/** The printed lines for one key: `section.key = ...`. */
const linesFor = (stdout, name) => stdout.split("\n").filter((line) => line.startsWith(`${name} =`));

test("AC-1457-1: WHEN a key is set only in the personal profile THEN every project resolves it, including one whose docs/profile.toml was made before the key was set", () => {
  const s = setup({ personal: '[defaults]\nlicence = "MIT"\nvisibility = "private"\n', project: '[defaults]\nlicence = "MIT"\n' });
  const get = cli(["config", "get", "defaults.visibility", s.dir], s);
  assert.equal(get.stdout, "private (personal)\n", get.stderr);
  const show = cli(["config", "show", "--resolved", s.dir], s);
  assert.equal(show.status, 0, show.stderr);
  assert.deepEqual(linesFor(show.stdout, "defaults.visibility"), ["defaults.visibility = private  # personal"]);
  const bare = setup({ personal: '[defaults]\nvisibility = "private"\n' });
  assert.deepEqual(linesFor(cli(["config", "show", "--resolved", bare.dir], bare).stdout, "defaults.visibility"), ["defaults.visibility = private  # personal"]);
});

test("AC-1457-2: WHEN a project sets the same key THEN the project value wins, and config get names the layer", () => {
  const s = setup({ personal: '[defaults]\nrisk_dial = "careful"\n', project: '[defaults]\nrisk_dial = "strict"\n' });
  const get = cli(["config", "get", "defaults.risk_dial", s.dir], s);
  assert.equal(get.status, 0, get.stderr);
  assert.equal(get.stdout, "strict (project)\n");
  assert.deepEqual(linesFor(cli(["config", "show", "--resolved", s.dir], s).stdout, "defaults.risk_dial"), ["defaults.risk_dial = strict  # project"]);
  const blank = setup({ personal: '[defaults]\nrisk_dial = "careful"\n', project: '[defaults]\nrisk_dial = ""\n' });
  assert.equal(cli(["config", "get", "defaults.risk_dial", blank.dir], blank).stdout, "careful (personal)\n", "a blank project value counts as not set");
});

test("AC-1457-2: WHEN the personal profile is a folder and the project sets the key THEN config get still prints the project value", () => {
  const s = setup({ project: '[defaults]\nrisk_dial = "low"\n' });
  mkdirSync(join(s.home, ".onrails", "profile.toml"), { recursive: true });
  const get = cli(["config", "get", "defaults.risk_dial", s.dir], s);
  assert.equal(get.stderr, "");
  assert.equal(get.stdout, "low (project)\n");
  assert.equal(get.status, 0);
});

test("AC-1457-3: WHEN config show --resolved runs THEN each key prints once with its value and layer, and a key set only in the template shows kit default", () => {
  const s = setup({ personal: '[web]\nframework = "Astro"\n', project: '[web]\nframework = "Next"\n' });
  const r = cli(["config", "show", "--resolved", s.dir], s);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trimEnd().split("\n");
  const names = lines.map((line) => line.split(" = ")[0]);
  assert.equal(new Set(names).size, names.length, "each key prints once");
  assert.ok(lines.every((line) => / = .*  # (project|personal|kit default)$/.test(line)), r.stdout);
  assert.deepEqual(linesFor(r.stdout, "web.framework"), ["web.framework = Next  # project"]);
  assert.deepEqual(linesFor(r.stdout, "defaults.package_manager"), ["defaults.package_manager = pnpm  # kit default"]);
  const sections = names.map((name) => name.slice(0, name.lastIndexOf(".")));
  assert.deepEqual(sections, [...sections].sort(), "sorted by section");
});

test("AC-1457-4: WHEN a resolved value looks like a secret THEN config show --resolved and profile show print no value for it", () => {
  const token = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
  const s = setup({ personal: `[notify]\nwebhook = "${token}"\n[accounts]\napi_token = "not-a-real-value-1457"\n` });
  for (const args of [["config", "show", "--resolved", s.dir], ["profile", "show"]]) {
    const r = cli(args, s);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!r.stdout.includes(token) && !r.stdout.includes("not-a-real-value-1457"), r.stdout);
    assert.equal(linesFor(r.stdout, "notify.webhook").length, 1, "the key still prints, without its value");
    assert.equal(linesFor(r.stdout, "accounts.api_token").length, 1, "a secret-looking name prints without its value");
  }
});

test("AC-1457-5: WHEN profile show --file runs THEN it prints the personal file as before", () => {
  const s = setup({ personal: '# mine\n[me]\ngithub_owner = "octo"\n', project: '[me]\ngithub_owner = "other"\n' });
  const r = cli(["profile", "show", "--file"], s);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `# ${s.home}/.onrails/profile.toml\n# mine\n[me]\ngithub_owner = "octo"\n`);
});

test("AC-1457-6: WHEN the bundle is rebuilt THEN the plugin's copy of the CLI lists and runs config show --resolved", () => {
  const s = setup({ project: '[web]\nframework = "Next"\n' });
  const plugin = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
  const env = safeEnv({ HOME: s.home, USERPROFILE: s.home });
  const help = spawnSync(process.execPath, [plugin, "--help"], { encoding: "utf8", env });
  assert.match(help.stdout, /config show --resolved \[dir\]/);
  assert.match(help.stdout, /profile show \[--file\]/);
  const r = spawnSync(process.execPath, [plugin, "config", "show", "--resolved", s.dir], { encoding: "utf8", env });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(linesFor(r.stdout, "web.framework"), ["web.framework = Next  # project"]);
});
