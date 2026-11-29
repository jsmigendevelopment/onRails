// #803: the offline plugin check, which holds Claude Code's documented plugin rules (2.1.323 added `engines`
// and the TypeScript hooks check to `claude plugin validate`). It never runs Claude Code and never calls the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp, unixOnly } from "./helpers.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(here, "..", "scripts", "plugin-check.mjs");
const REPO = join(here, "..", "..");
const { checkPlugin, isVersionRange } = await import(pathToFileURL(SCRIPT).href);

const PLUGIN = { name: "demo", version: "1.0.0", description: "A demo.", author: { name: "Demo" } };
const MARKET = { name: "demo-market", description: "A demo marketplace.", owner: { name: "Demo" }, plugins: [{ name: "demo", source: "./plugin", description: "A demo." }] };

// A marketplace root with one plugin in ./plugin; `plugin` and `market` replace the defaults, `extra` adds files.
function fixture({ plugin = PLUGIN, market = MARKET, extra = {} } = {}) {
  const root = tmp("onrails-plugin-check-");
  const files = {
    ".claude-plugin/marketplace.json": JSON.stringify(market),
    "plugin/.claude-plugin/plugin.json": JSON.stringify(plugin),
    "plugin/skills/hello/SKILL.md": "---\nname: hello\n---\n",
    ...extra,
  };
  for (const [path, text] of Object.entries(files)) put(root, path, text);
  return root;
}
const withPlugin = (fields) => fixture({ plugin: { ...PLUGIN, ...fields } });
const withEntry = (fields) => fixture({ market: { ...MARKET, plugins: [{ ...MARKET.plugins[0], ...fields }] } });
const run = (root, ...args) => spawnSync(process.execPath, [SCRIPT, ...args, root], { encoding: "utf8", env: safeEnv() });

test("AC-803-1: the repo's own marketplace and plugin manifests pass the offline check with no warnings", () => {
  const { errors, warnings } = checkPlugin(REPO);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
  const r = run(REPO, "--strict");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Validating marketplace manifest: .*marketplace\.json/);
  assert.match(r.stdout, /Validating plugin manifest: .*plugin\.json/);
  assert.match(r.stdout, /✔ Validation passed\n/);
  assert.deepEqual(checkPlugin(fixture()), { errors: [], warnings: [] });
});

test("AC-803-2: `engines` must be an object with a version range under claude-code, in the manifest and in the marketplace entry", () => {
  for (const range of [">=2.1.323", "^2.1.0", ">=2.1.323 <3", "2.1.x", "2.1", ">=2.1.0 || >=3.0.0", "1.2.3 - 2.3.4", "*",
    ">= 2.1.0", "<= 3.0.0", "= 2.1.0", "> 2.0.0 < 3.0.0", "~ 1.2.3", "^ 1.2", "~>1.2", "v2.1.0", "1.x || 2.x", "1 - 2", ">=1.2.3-beta.1", "<2.1.0||>=3"]) {
    assert.ok(isVersionRange(range), range);
    assert.deepEqual(checkPlugin(withPlugin({ engines: { "claude-code": range } })), { errors: [], warnings: [] }, range);
    assert.deepEqual(checkPlugin(withEntry({ engines: { "claude-code": range } })), { errors: [], warnings: [] }, range);
  }
  for (const bad of ["latest", "", "two", ">=", ">=2.1.0 and <3", "=>1", ">>1", "1.2.3.4", "01.2.3", "^", "1.2.3 -", 2.1, null, [">=2.1.0"]]) {
    assert.equal(isVersionRange(bad), false, String(bad));
    const fromManifest = checkPlugin(withPlugin({ engines: { "claude-code": bad } })).errors;
    assert.match(fromManifest.join("\n"), /Must be a version range such as ">=2\.1\.0"/, String(bad));
    assert.match(checkPlugin(withEntry({ engines: { "claude-code": bad } })).errors.join("\n"), /^plugins\[0\]\.engines\.claude-code: Must be a version range/m, String(bad));
  }
  // Documented as a warning, not an error: the field is ignored at load time.
  for (const notObject of ["^2.1.0", [">=2.1.0"], 5]) {
    const manifest = checkPlugin(withPlugin({ engines: notObject }));
    assert.deepEqual(manifest.errors, []);
    assert.match(manifest.warnings.join("\n"), /'engines' must be an object such as \{ "claude-code": ">=2\.1\.0" \}/);
    assert.match(checkPlugin(withEntry({ engines: notObject })).warnings.join("\n"), /'engines' must be an object/);
  }
});

test("AC-803-3: a plugin name has no spaces, `@`, `:` or slashes, and does not pass as one of Anthropic's own", () => {
  for (const name of ["", "my plugin", "a@b", "a:b", "a/b", "a\\b", "a\u0007b", "a\u202eb"]) {
    assert.match(checkPlugin(withPlugin({ name })).errors.join("\n"), /name/, JSON.stringify(name));
  }
  for (const name of ["claude-tools", "Claude_Tools", "anthropic-x", "anthropics-x", "cc-plugin-x", "claude", "claude-code", "claude-mods", "official-claude-tools", "claude--code"]) {
    assert.match(checkPlugin(withPlugin({ name })).errors.join("\n"), /is reserved: it passes as one of Anthropic's own/, name);
  }
  assert.match(checkPlugin(withPlugin({ name: "mcp-for-claude" })).warnings.join("\n"), /reads as one of Anthropic's own/);
  assert.match(checkPlugin(withPlugin({ name: "My_Plugin" })).warnings.join("\n"), /not kebab-case/);
  assert.deepEqual(checkPlugin(withPlugin({ name: "or" })), { errors: [], warnings: [] });
});

test("AC-803-4: a missing version, description or author warns, and an unknown top-level key warns, so --strict fails", () => {
  for (const key of ["version", "description", "author"]) {
    const { [key]: _gone, ...rest } = PLUGIN;
    const result = checkPlugin(fixture({ plugin: rest }));
    assert.deepEqual(result.errors, [], key);
    assert.match(result.warnings.join("\n"), new RegExp(key), key);
    assert.equal(run(fixture({ plugin: rest }), "--strict").status, 1, key);
    assert.equal(run(fixture({ plugin: rest })).status, 0, `${key} without --strict`);
  }
  const typo = checkPlugin(withPlugin({ keywrods: ["x"] }));
  assert.deepEqual(typo.errors, []);
  assert.match(typo.warnings.join("\n"), /Unknown field 'keywrods'/);
  assert.equal(checkPlugin(withPlugin({ author: {} })).errors.length, 1);
  assert.match(checkPlugin(withPlugin({ homepage: "not a url" })).errors.join("\n"), /homepage/);
});

test("AC-803-5: a component path starts with ./, stays inside the plugin and exists", () => {
  const bad = { "no dot slash": "extra", "has ..": "./../x", "missing": "./nope/" };
  for (const [why, path] of Object.entries(bad)) {
    assert.ok(checkPlugin(withPlugin({ skills: [path] })).errors.length > 0, why);
  }
  assert.match(checkPlugin(withPlugin({ skills: ["./../x"] })).errors.join("\n"), /Path contains "\.\."/);
  assert.match(checkPlugin(withPlugin({ agents: ["./nope.md"] })).errors.join("\n"), /Path not found/);
  const ok = fixture({ plugin: { ...PLUGIN, skills: ["./more/", "."] }, extra: { "plugin/more/x/SKILL.md": "x" } });
  assert.deepEqual(checkPlugin(ok), { errors: [], warnings: [] });
  // No page documents a missing SKILL.md as a validator message, so a helper folder under skills/ passes.
  assert.deepEqual(checkPlugin(fixture({ extra: { "plugin/skills/_shared/notes.md": "x" } })), { errors: [], warnings: [] });
  assert.match(checkPlugin(fixture({ extra: { "plugin/CLAUDE.md": "x" } })).warnings.join("\n"), /CLAUDE\.md at the plugin root is not loaded/);
});

test("AC-803-6: the marketplace needs a valid name and owner, unique plugin names and ./ sources that exist", () => {
  const market = (fields) => fixture({ market: { ...MARKET, ...fields } });
  for (const name of ["", "has space", "a/b", "..", "a..b", "-lead", "claude-code-plugins", "official-claude-plugins", "inline", "builtin", "skills-dir", "synced", "claudeai-x"]) {
    assert.ok(checkPlugin(market({ name })).errors.length > 0, JSON.stringify(name));
  }
  assert.ok(checkPlugin(market({ owner: {} })).errors.length > 0);
  assert.match(checkPlugin(market({ description: undefined })).warnings.join("\n"), /No marketplace description provided/);
  assert.match(checkPlugin(market({ plugins: [] })).warnings.join("\n"), /Marketplace has no plugins defined/);
  const twice = checkPlugin(market({ plugins: [MARKET.plugins[0], MARKET.plugins[0]] }));
  assert.match(twice.errors.join("\n"), /Duplicate plugin name "demo" found in marketplace/);
  for (const source of ["plugin", "./../plugin", "./missing"]) {
    assert.ok(checkPlugin(withEntry({ source })).errors.length > 0, source);
  }
  assert.match(checkPlugin(withEntry({ source: "plugin" })).errors.join("\n"), /must start with "\.\/"/);
  assert.match(checkPlugin(withEntry({ name: "bad name" })).errors.join("\n"), /Plugin name cannot contain spaces/);
  assert.match(checkPlugin(withEntry({ typo: 1 })).warnings.join("\n"), /Unknown field 'typo'/);
  assert.match(checkPlugin(withEntry({ version: "9.9.9" })).warnings.join("\n"), /Entry declares version "9\.9\.9" but .*plugin\.json says "1\.0\.0"/);
});

test("AC-803-7: a plugin whose hooks.json holds `modules` fails the offline check, which says to run claude plugin validate; plain hooks pass", () => {
  const mod = { "plugin/hooks/hooks.json": JSON.stringify({ modules: ["./register.ts"] }), "plugin/hooks/register.ts": "export function register() {}\n" };
  const withModules = checkPlugin(fixture({ extra: mod }));
  assert.match(withModules.errors.join("\n"), /TypeScript hooks check \(Claude Code 2\.1\.323\)/);
  assert.match(withModules.errors.join("\n"), /claude plugin validate/);
  const declared = { ...mod, "plugin/config/mod.json": JSON.stringify({ modules: ["./register.ts"] }) };
  assert.match(checkPlugin(fixture({ plugin: { ...PLUGIN, hooks: "./config/mod.json" }, extra: declared })).errors.join("\n"), /claude plugin validate/);
  // The docs call all of these valid: command hooks in a file, inline hooks, `types`, and `experimental.themes`.
  const command = { hooks: { PostToolUse: [{ matcher: "Write", hooks: [{ type: "command", command: "echo ok" }] }] } };
  const plain = [
    fixture({ extra: { "plugin/hooks/hooks.json": JSON.stringify(command) } }),
    fixture({ plugin: { ...PLUGIN, hooks: command.hooks } }),
    fixture({ plugin: { ...PLUGIN, hooks: "./config/extra-hooks.json" }, extra: { "plugin/config/extra-hooks.json": JSON.stringify(command) } }),
    fixture({ plugin: { ...PLUGIN, types: "./types/index.d.ts" } }),
    fixture({ plugin: { ...PLUGIN, experimental: { themes: "./themes/" } }, extra: { "plugin/themes/dark.json": "{}" } }),
    withEntry({ themes: "./themes/", hooks: command.hooks }),
  ];
  for (const root of plain) assert.deepEqual(checkPlugin(root), { errors: [], warnings: [] });
  // The real plugin has none of these, so the check is not needed for it.
  assert.deepEqual(checkPlugin(REPO).errors, []);
});

test("AC-803-9: an object `source` and a bare name under metadata.pluginRoot pass; a bare name with no pluginRoot still needs ./", () => {
  const objects = [
    { source: "github", repo: "acme/formatter", ref: "v2.0.0" },
    { source: "url", url: "https://git.example.com/acme/formatter.git" },
    { source: "git-subdir", url: "https://github.com/acme/monorepo.git", path: "tools/formatter" },
    { source: "npm", package: "@acme/formatter", version: "^2.0.0" },
    { source: "archive", url: "https://artifacts.example.com/formatter-2.0.0.zip" },
    { source: "command", command: "my-tool claude-plugin-path" },
  ];
  for (const source of objects) assert.deepEqual(checkPlugin(withEntry({ source })), { errors: [], warnings: [] }, source.source);
  const bare = (pluginRoot, source) => fixture({
    market: { ...MARKET, metadata: pluginRoot === undefined ? undefined : { pluginRoot }, plugins: [{ ...MARKET.plugins[0], source }] },
    extra: { "plugin/plugins/demo/.claude-plugin/plugin.json": JSON.stringify(PLUGIN) },
  });
  assert.deepEqual(checkPlugin(bare("./plugin/plugins", "demo")), { errors: [], warnings: [] });
  assert.match(checkPlugin(bare("./plugin/plugins", "nope")).errors.join("\n"), /source: Path not found: nope/);
  assert.match(checkPlugin(bare(undefined, "demo")).errors.join("\n"), /must start with "\.\/"/);
  assert.match(checkPlugin(bare("./plugin/plugins", "team/demo")).errors.join("\n"), /must start with "\.\/"/);
  assert.match(checkPlugin(withEntry({ source: 5 })).errors.join("\n"), /source: Invalid input/);
  assert.match(checkPlugin(withEntry({ source: undefined })).errors.join("\n"), /source is required/);
});

test("AC-803-10: only the documented marketplace names are impersonation; other names that contain claude pass", () => {
  const market = (name) => fixture({ market: { ...MARKET, name } });
  for (const name of ["acme-claude-plugins", "my-claude-skills", "claude-fans", "anthropic-fans", "acme-official", "acme-plugins"]) {
    assert.deepEqual(checkPlugin(market(name)), { errors: [], warnings: [] }, name);
  }
  for (const name of ["official-claude-plugins", "claude-plugins-v2", "anthropic-marketplace-v3", "claude-code-plugins-v2", "caf\u00e9-market"]) {
    assert.match(checkPlugin(market(name)).errors.join("\n"), /impersonates an official/, name);
  }
  assert.match(checkPlugin(market("claude.code.plugins")).errors.join("\n"), /another spelling of "claude-code-plugins"/);
  assert.match(checkPlugin(market("claude-code-plugins.")).errors.join("\n"), /another spelling of "claude-code-plugins"/);
});

test("AC-803-11: a symlink is never read, a dangling one in skills/ does not crash, and an entry's top-level `themes` does not warn", unixOnly, () => {
  // The manifest outside the root is invalid (a reserved name), so reading it through a link would show up as an error.
  const outside = tmp("onrails-plugin-outside-");
  put(outside, ".claude-plugin/plugin.json", JSON.stringify({ ...PLUGIN, name: "claude-outside" }));
  const bySource = (source) => fixture({ market: { ...MARKET, plugins: [{ ...MARKET.plugins[0], source }] } });
  const folderLink = bySource("./linked");
  symlinkSync(outside, join(folderLink, "linked"));
  const viaFolder = checkPlugin(folderLink);
  assert.deepEqual(viaFolder.errors, []);
  assert.match(viaFolder.warnings.join("\n"), /Local source "\.\/linked" is or traverses a symlink, so .* was not read/);
  const fileLink = bySource("./plugin2");
  mkdirSync(join(fileLink, "plugin2", ".claude-plugin"), { recursive: true });
  symlinkSync(join(outside, ".claude-plugin", "plugin.json"), join(fileLink, "plugin2", ".claude-plugin", "plugin.json"));
  const viaFile = checkPlugin(fileLink);
  assert.deepEqual(viaFile.errors, []);
  assert.match(viaFile.warnings.join("\n"), /plugin\.json is or traverses a symlink, so it was not read/);
  const dangling = fixture();
  symlinkSync(join(dangling, "nowhere"), join(dangling, "plugin", "skills", "gone"));
  assert.deepEqual(checkPlugin(dangling), { errors: [], warnings: [] });
  const declared = fixture({ plugin: { ...PLUGIN, skills: ["./skills/gone/"] } });
  symlinkSync(join(declared, "nowhere"), join(declared, "plugin", "skills", "gone"));
  assert.match(checkPlugin(declared).errors.join("\n"), /skills: Path not found: \.\/skills\/gone\//);
  assert.deepEqual(checkPlugin(withEntry({ themes: "./themes/" })).warnings, []);
});

test("AC-803-8: pack:check runs the offline plugin check in strict mode, and the CI validator is new enough to know `engines`", () => {
  const pkg = JSON.parse(readFileSync(join(REPO, "cli", "package.json"), "utf8"));
  assert.match(pkg.scripts["pack:check"], /node scripts\/plugin-check\.mjs --strict/);
  assert.ok(pkg.scripts["plugin:check"], "plugin:check runs it alone");
  const workflow = readFileSync(join(REPO, ".github", "workflows", "check-skills.yml"), "utf8");
  const pinned = [...workflow.matchAll(/@anthropic-ai\/claude-code@(\d+)\.(\d+)\.(\d+) plugin validate (\S+)/g)];
  assert.deepEqual(pinned.map((m) => m[4]).sort(), [".", "./plugin"], "both the plugin and the marketplace are validated");
  for (const [, major, minor, patch] of pinned) {
    const atLeast = Number(major) > 2 || (Number(major) === 2 && (Number(minor) > 1 || (Number(minor) === 1 && Number(patch) >= 323)));
    assert.ok(atLeast, `Claude Code ${major}.${minor}.${patch} predates the 2.1.323 engines and TypeScript hooks checks`);
  }
});
