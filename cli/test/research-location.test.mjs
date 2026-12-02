import assert from "node:assert/strict";
import { closeSync, mkdirSync, openSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "./child.mjs";
import { exists, fake, put, read, safeEnv, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPT = join(ROOT, ".agents/skills/research/scripts/research-library.mjs");
const personal = (name, path) => `[research]\r\nlibrary = "${name}"\r\nlibrary_path = '${path}'\r\n`;
const privateMode = '[research]\r\nlocation = "private"\r\nlibrary = "project/ignored"\r\nlibrary_path = "ignored"\r\n';
const stdio = ["ignore", "pipe", "pipe"];
const route = (project, env, cwd) => run(["destination", project], env, cwd);

function run(args, env, cwd) {
  const dir = tmp("onrails-research-output-");
  const output = openSync(join(dir, "out"), "w");
  const errors = openSync(join(dir, "err"), "w");
  try {
    const { status, error } = spawnSync(process.execPath, [SCRIPT, ...args], { env, cwd, stdio: ["ignore", output, errors], timeout: 5000 });
    if (error) throw error;
    return { status, stdout: read(dir, "out"), stderr: read(dir, "err") };
  } finally {
    closeSync(output);
    closeSync(errors);
  }
}

function fixture() {
  const project = tmp("onrails project ");
  const library = tmp("onrails library ");
  const personalDir = tmp("onrails-personal-");
  const bin = tmp("onrails-bin-");
  const prefix = tmp("onrails-prefix-");
  const env = safeEnv({ HOME: personalDir, USERPROFILE: personalDir, npm_config_prefix: prefix,
    RESEARCH_FIXTURE_PROJECT: project, RESEARCH_FIXTURE_LIBRARY: library, RESEARCH_FIXTURE_BIN: bin }, { bins: [bin] });
  for (const dir of [project, personalDir]) mkdirSync(join(dir, ".git"));
  put(project, "docs/profile.toml", privateMode);
  put(project, "docs/research/README.md", "Project index\n");
  put(library, "index.md", "Library index\n");
  fake(bin, "gh", `#!/bin/sh
printf '%s\n' "$*" >> "$RESEARCH_FIXTURE_BIN/gh.calls"
[ "$(ls -A "$RESEARCH_FIXTURE_PROJECT/docs/research")" = README.md ] || exit 8
[ "$(cat "$RESEARCH_FIXTURE_PROJECT/docs/research/README.md")" = 'Project index' ] || exit 8
[ "$(cat "$RESEARCH_FIXTURE_LIBRARY/index.md")" = 'Library index' ] || exit 8
for path in entries evidence provenance; do
  [ ! -e "$RESEARCH_FIXTURE_LIBRARY/$path" ] || exit 8
done
case "$2" in
  repos/person/private) echo true ;;
  repos/person/public) echo false ;;
  repos/person/unknown) echo null ;;
  *) exit 1 ;;
esac
`);
  for (const name of ["npm", "npx", "corepack"]) fake(bin, name, '#!/bin/sh\ntouch "$RESEARCH_FIXTURE_BIN/package-manager.called"\nexit 7\n');
  const noPackageManager = () => {
    assert.ok(!exists(bin, "package-manager.called"));
    assert.deepEqual(readdirSync(prefix), []);
  };
  return { project, library, personalDir, bin, env, noPackageManager };
}

test("AC-1289-1: private research uses only the library's manifest paths and index", { skip: process.platform === "win32" }, () => {
  const { project, library, personalDir, bin, env, noPackageManager } = fixture();
  put(personalDir, ".ai-dev-workflow/profile.toml", personal("person/public", "ignored legacy path"));
  put(personalDir, ".onrails/profile.toml", personal("person/private", library));
  const git = (...args) => execFileSync("git", ["-C", project, ...args], { env, stdio, encoding: "utf8" });
  git("init", "--quiet", "--template=");
  git("add", "--", "docs/research/README.md");
  const status = () => git("status", "--porcelain=v1", "--untracked-files=all", "--", "docs/research/");
  const before = status();
  const dest = route(project, env, personalDir);
  assert.equal(dest.status, 0, dest.stderr);
  const selection = JSON.parse(dest.stdout);
  assert.deepEqual(selection, { location: "private", library: "person/private", library_path: library });
  assert.equal(read(bin, "gh.calls"), "api repos/person/private --jq .private\n");

  const manifest = JSON.parse(read(ROOT, "templates/research-library/research-library.json"));
  Object.assign(manifest.layout, { report: "entries/{slug}.md", store: "evidence/{slug}", provenance: "provenance/{slug}.json" });
  manifest.index = [{ file: "index.md", insert: "file-end", entry: "{slug}" }];
  put(library, "research-library.json", JSON.stringify(manifest));
  put(library, manifest.provenance.schema, "{}\n");
  put(library, "vars.json", '{"slug":"choice"}');
  const dir = selection.library_path;
  const vars = join(dir, "vars.json");
  const paths = run(["paths", dir, vars], env, personalDir);
  assert.equal(paths.status, 0, paths.stderr);
  const { report, store, provenance } = JSON.parse(paths.stdout);
  put(dir, report, "# Dossier\n");
  put(dir, `${store}/claims.csv`, "Sample claim\n");
  put(dir, provenance, "{}\n");
  const index = run(["index", dir, vars], env, personalDir);
  assert.equal(index.status, 0, index.stderr);
  assert.equal(read(library, "entries/choice.md"), "# Dossier\n");
  assert.equal(read(library, "evidence/choice/claims.csv"), "Sample claim\n");
  assert.equal(read(library, "provenance/choice.json"), "{}\n");
  assert.equal(read(library, "index.md"), "Library index\nchoice\n");
  assert.equal(status(), before);
  assert.equal(read(project, "docs/research/README.md"), "Project index\n");
  noPackageManager();
});

test("AC-1289-2: missing, public and unverifiable libraries give a setup step before any write", { skip: process.platform === "win32" }, () => {
  const { project, library, personalDir, bin, env, noPackageManager } = fixture();
  put(project, "docs/stack.md", "## Automation level\n\n- **Level:** full\n");
  for (const [name, reason] of [[null, /personal profile/], ["public", /is public/], ["unknown", /GitHub gave/], ["missing", /couldn't confirm/]]) {
    if (name) put(personalDir, ".ai-dev-workflow/profile.toml", personal(`person/${name}`, library));
    const result = route(project, env, personalDir);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Setup step for you/);
    assert.match(result.stderr, reason);
    if (!name) assert.ok(!exists(bin, "gh.calls"));
    assert.deepEqual(readdirSync(join(project, "docs/research")), ["README.md"]);
    assert.equal(read(project, "docs/research/README.md"), "Project index\n");
    assert.deepEqual(readdirSync(library), ["index.md"]);
    assert.equal(read(library, "index.md"), "Library index\n");
  }
  assert.equal(read(bin, "gh.calls"), ["public", "unknown", "missing"].map((name) => `api repos/person/${name} --jq .private\n`).join(""));
  noPackageManager();
});

test("AC-1289-3: a missing profile, unset location and explicit repo use the existing repo route", () => {
  const project = tmp("onrails-project-");
  const { library, personalDir, bin, env, noPackageManager } = fixture();
  put(personalDir, ".onrails/profile.toml", personal("person/private", library));
  for (const profile of [null, "[research]\n", "research.location = 'repo'\r\n"]) {
    if (profile !== null) put(project, "docs/profile.toml", profile);
    const result = route(project, env, personalDir);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { location: "repo" });
  }
  assert.ok(!exists(bin, "gh.calls"));
  noPackageManager();
});

test("AC-1289-4: the kit's project profile selects private research", () => {
  const personalDir = tmp("onrails-personal-");
  const result = route(ROOT, safeEnv({ HOME: personalDir, USERPROFILE: personalDir }), personalDir);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Setup step for you.*personal profile/);
});
