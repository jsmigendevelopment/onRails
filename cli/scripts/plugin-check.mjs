#!/usr/bin/env node
// An offline check of the plugin and marketplace manifests against Claude Code's documented rules
// (https://code.claude.com/docs/en/plugins/manifest-reference and .../marketplace-reference).
// It needs no Claude Code and no network. `claude plugin validate` stays the authority: CI runs it on
// both manifests (check-skills.yml), and this catches the same mistakes first, in `pack:check` and `npm test`.
// Usage:  node scripts/plugin-check.mjs [--strict] [marketplace-root]    (--strict fails on warnings, like claude)
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const LISTING = ["icon", "documentationUrl", "supportUrl", "privacyPolicyUrl", "termsOfServiceUrl"];
const MANIFEST_KEYS = new Set([
  "$schema", "name", "displayName", "version", "description", "author", "homepage", "repository", "license", "keywords", "metadata",
  ...LISTING, "defaultEnabled", "engines", "dependencies", "network", "userConfig", "types", "channels", "skills", "commands",
  "agents", "hooks", "mcpServers", "lspServers", "outputStyles", "workflows", "experimental",
]);
const ENTRY_KEYS = new Set([
  ...[...MANIFEST_KEYS].filter((k) => !LISTING.includes(k)),
  "source", "category", "tags", "strict", "relevance", "headers", "headersHelper", "themes",
]);
const MARKET_KEYS = new Set([
  "$schema", "name", "owner", "plugins", "description", "version", "metadata", "forceRemoveDeletedPlugins",
  "allowCrossMarketplaceDependenciesOn", "renames",
]);
const PATH_KEYS = ["skills", "commands", "agents", "hooks", "mcpServers", "lspServers", "outputStyles", "workflows"];
const RESERVED_MARKETPLACES = new Set([
  "claude-code-marketplace", "claude-code-plugins", "claude-plugins-official", "anthropic-marketplace", "anthropic-plugins", "agent-skills",
  "anthropic-agent-skills", "life-sciences", "knowledge-work-plugins", "claude-for-legal", "claude-for-financial-services",
  "financial-services-plugins", "first-party-plugins", "claude-tag-plugins", "claude-community", "claude-plugins-community", "healthcare",
  "anthropic-plugin-directory", "claude-plugin-directory", "inline", "builtin", "skills-dir", "synced", "claude-plugin-test",
  "constructor", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toLocaleString", "toString", "valueOf",
]);
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
const TS_HOOKS = (path) => `TypeScript hooks check (Claude Code 2.1.323): this plugin is a mod (its hooks.json holds "modules"), which the offline check can't type-check. Run "claude plugin validate ${path} --strict" with Claude Code 2.1.323 or later.`;

// node-semver's range grammar (https://github.com/npm/node-semver#ranges), which the docs name for `engines`: comparator sets joined
// by `||`, each a hyphen range or space-separated comparators (an operator may be followed by spaces), with x-ranges, `~`, `~>` and `^`.
const NUM = "0|[1-9]\\d*";
const XID = `(?:${NUM}|[xX*])`;
const PRE_ID = `(?:${NUM}|\\d*[a-zA-Z-][a-zA-Z0-9-]*)`;
const XPLAIN = `[v=\\s]*${XID}(?:\\.${XID}(?:\\.${XID}(?:-${PRE_ID}(?:\\.${PRE_ID})*)?(?:\\+[a-zA-Z0-9-]+(?:\\.[a-zA-Z0-9-]+)*)?)?)?`;
const COMPARATOR = new RegExp(`^(?:(?:<|>)?=?\\s*|~>?|\\^)${XPLAIN}$`);
const HYPHEN = new RegExp(`^\\s*${XPLAIN}\\s+-\\s+${XPLAIN}\\s*$`);

function isComparatorSet(set) {
  const text = set.trim();
  if (HYPHEN.test(text)) return true;
  const tight = text.replace(/(<=|>=|<|>|=)\s+/g, "$1").replace(/(~>?|\^)\s+/g, "$1");
  return tight.split(/\s+/).filter(Boolean).every((token) => COMPARATOR.test(token));
}

export function isVersionRange(value) {
  return typeof value === "string" && value.trim() !== "" && value.split("||").every(isComparatorSet);
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const typeName = (v) => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);
const kebab = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-");

function readManifest(path, out) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    out.errors.push(`${path}:${error.code === "ENOENT" ? "file not found" : `not valid JSON (${error.message})`}`);
    return undefined;
  }
}

// What `claude plugin validate` says about a plugin name: shape first, then names that pass as Anthropic's own.
// Returns false when it reported an error.
function checkPluginName(name, say) {
  const fail = (message) => {
    say.error(message);
    return false;
  };
  if (typeof name !== "string" || name === "") return fail("Plugin name is required (a non-empty string)");
  if (/\s/.test(name)) return fail('Plugin name cannot contain spaces. Use kebab-case (e.g., "my-plugin")');
  if (CONTROL.test(name)) return fail("Plugin name cannot contain control or bidirectional-formatting characters");
  if (/[@:/\\]/.test(name)) return fail(`Plugin name "${name}" cannot contain "@", ":" or path separators`);
  const k = kebab(name);
  const own = /^(claude|anthropics?|cc-plugin)-/.test(k) || ["claude", "anthropic", "anthropics", "claude-code", "claude-mods"].includes(k)
    || /(^|-)official-(claude|anthropic)(-|$)|(^|-)(claude|anthropic)-official(-|$)/.test(k);
  if (own) return fail(`Plugin name "${name}" is reserved: it passes as one of Anthropic's own`);
  if (/(^|-)(claude|anthropics?)(-|$)/.test(k)) say.warn(`Plugin name "${name}" reads as one of Anthropic's own`);
  return true;
}

// `say.error` gets the full label (`plugins[0].engines`), so an entry passes `say` with a prefix on warn only.
function checkEngines(engines, label, say) {
  if (engines === undefined) return;
  if (!isObject(engines)) return say.warn(`'engines' must be an object such as { "claude-code": ">=2.1.0" }; got ${typeName(engines)}. It will be ignored at load time.`);
  if ("claude-code" in engines && !isVersionRange(engines["claude-code"])) {
    say.error(`${label}.claude-code: Must be a version range such as ">=2.1.0"; got ${JSON.stringify(engines["claude-code"])}. It will be ignored at load time.`);
  }
}

function checkUnknownKeys(object, known, say) {
  for (const key of Object.keys(object)) if (!known.has(key)) say.warn(`Unknown field '${key}'. Claude Code ignores it at load time.`);
}

// Every component path starts with ./ (skills also takes "."), stays inside the plugin and exists.
function checkPaths(manifest, dir, say) {
  for (const key of PATH_KEYS) {
    const value = manifest[key];
    const paths = (Array.isArray(value) ? value : [value]).filter((p) => typeof p === "string" && !/^https:\/\//.test(p));
    for (const p of paths) {
      if (p.split(/[\\/]/).includes("..")) say.error(`${key}: Path contains ".." which could be a path traversal attempt: ${p}`);
      else if (!p.startsWith("./") && !(key === "skills" && p === ".")) say.error(`${key}: Path must start with "./": ${p}`);
      else if (!existsSync(join(dir, p))) say.error(`${key}: Path not found: ${p}`);
    }
  }
}

// The first part of `rel` (a path under `base`) that is a symlink, so a source is never read through one.
function symlinkOn(base, rel) {
  let at = base;
  for (const part of rel.split(/[\\/]/).filter((p) => p !== "" && p !== ".")) {
    at = join(at, part);
    try {
      if (lstatSync(at).isSymbolicLink()) return at;
    } catch {
      return undefined; // a part that does not exist is reported as "Path not found" elsewhere
    }
  }
  return undefined;
}

// A mod is a plugin whose hooks file holds `modules` (mods reference, "Files"). Plain command hooks are not.
function declaresHookModules(m, dir) {
  const declared = [m.hooks ?? []].flat();
  if (declared.some((h) => isObject(h) && "modules" in h)) return true;
  const files = ["./hooks/hooks.json", ...declared.filter((h) => typeof h === "string" && h.endsWith(".json") && h.startsWith("./") && !h.includes(".."))];
  return files.some((f) => {
    if (symlinkOn(dir, f)) return false;
    try {
      const json = JSON.parse(readFileSync(join(dir, f), "utf8"));
      return isObject(json) && "modules" in json;
    } catch {
      return false; // missing or malformed: `claude plugin validate` reports it, this check only looks for modules
    }
  });
}

function checkManifest(m, dir, say) {
  if (checkPluginName(m.name, say) && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(m.name)) say.warn(`Plugin name "${m.name}" is not kebab-case`);
  for (const key of ["version", "description", "author"]) if (m[key] === undefined) say.warn(`No ${key} field. Add one so users can tell what they install`);
  if (m.author !== undefined && !(isObject(m.author) && typeof m.author.name === "string" && m.author.name !== "")) say.error("Author name cannot be empty");
  if (m.homepage !== undefined && !URL.canParse(String(m.homepage))) say.error(`homepage must parse as a URL; got ${JSON.stringify(m.homepage)}`);
  checkEngines(m.engines, "engines", say);
  checkUnknownKeys(m, MANIFEST_KEYS, say);
  checkPaths(m, dir, say);
  if (existsSync(join(dir, "CLAUDE.md"))) say.warn("CLAUDE.md at the plugin root is not loaded as context. Put instructions in a skill");
  if (declaresHookModules(m, dir)) say.error(TS_HOOKS(dir));
}

// Names the docs call impersonation: `official-claude-plugins` and `claude-plugins-v2` are their examples, and any non-ASCII name.
// Another spelling of a reserved name is a separate refusal. `acme-claude-plugins` is not on the list, so it passes.
function reservedSpelling(name) {
  const k = name.replace(/[^A-Za-z0-9_]+/g, "-").replace(/-+$/, "");
  return k !== name && RESERVED_MARKETPLACES.has(k) ? k : undefined;
}

function impersonates(name) {
  const k = name.toLowerCase().replace(/[^a-z0-9_]+/g, "-");
  const words = k.split(/[-_]/);
  const base = k.replace(/-v?\d+$/, "");
  return (words.includes("official") && words.some((w) => w === "claude" || w === "anthropic"))
    || (base !== k && (RESERVED_MARKETPLACES.has(base) || /^(claude|anthropic)-(plugins?|marketplace)$/.test(base)))
    || /[^\x00-\x7f]/.test(name);
}

function marketplaceNameProblem(name) {
  if (typeof name !== "string" || name === "") return "Marketplace must have a name";
  if (/\s/.test(name)) return 'Marketplace name cannot contain spaces. Use kebab-case (e.g., "my-marketplace")';
  if (CONTROL.test(name)) return "Marketplace name cannot contain control or bidirectional-formatting characters";
  if (/[/\\]/.test(name) || name.includes("..") || name === ".") return 'Marketplace name cannot contain path separators (/ or \\), ".." sequences, or be "."';
  if (RESERVED_MARKETPLACES.has(name) || /^claudeai-/.test(name)) return `Marketplace name "${name}" is reserved`;
  if (impersonates(name)) return `Marketplace name impersonates an official Anthropic/Claude marketplace: "${name}"`;
  const spelling = reservedSpelling(name);
  if (spelling) return `Marketplace name "${name}" is another spelling of "${spelling}", a reserved marketplace name`;
  if (!ID.test(name)) return `Claude Code cannot install plugins from marketplace "${name}". Each part of a plugin id (plugin@marketplace) may use only the letters a-z and A-Z, digits, ".", "_" and "-", and must start with a letter or digit. Change the marketplace's "name".`;
  return undefined;
}

// A bare name is one directory name (no "/"), and it resolves under `metadata.pluginRoot` (Claude Code 2.1.239 and later).
function bareName(source, pluginRoot) {
  return typeof pluginRoot === "string" && pluginRoot !== "" && !isAbsolute(pluginRoot) && !/[\\/]/.test(source) ? join(pluginRoot, source) : undefined;
}

// Returns the plugin folder when the entry's source is a relative path that exists. An object source (github, url, git-subdir, npm,
// archive, command) is fetched at install time and has nothing here to read, so it passes.
function checkEntrySource(entry, root, pluginRoot, say) {
  const { source } = entry;
  if (isObject(source)) return undefined;
  const relative = typeof source === "string" && source !== "." && !source.startsWith("./") ? bareName(source, pluginRoot) : source;
  let problem;
  if (source === undefined) problem = "source is required";
  else if (typeof source !== "string") problem = "source: Invalid input";
  else if (source.split(/[\\/]/).includes("..") || String(pluginRoot).split(/[\\/]/).includes("..")) problem = `source: Path contains "..": ${source}`;
  else if (relative === undefined) problem = 'source: Invalid string: must start with "./"';
  else if (!existsSync(join(root, relative))) problem = `source: Path not found: ${source}`;
  if (problem) say.error(problem);
  if (problem) return undefined;
  const link = symlinkOn(root, relative);
  if (link) say.warn(`Local source "${source}" is or traverses a symlink, so ${link} was not read`);
  return link ? undefined : join(root, relative);
}

// Checks the marketplace and the manifest of every plugin it lists from a relative path.
export function collect(root) {
  const out = { errors: [], warnings: [], files: [] };
  const say = (prefix) => ({ error: (m) => out.errors.push(prefix + m), warn: (m) => out.warnings.push(prefix + m) });
  const file = join(root, ".claude-plugin", "marketplace.json");
  const market = readManifest(file, out);
  if (!market) return out;
  out.files.push(`marketplace manifest: ${file}`);
  const top = say("");
  const nameProblem = marketplaceNameProblem(market.name);
  if (nameProblem) top.error(nameProblem);
  if (!isObject(market.owner) || typeof market.owner.name !== "string" || market.owner.name === "") top.error("Author name cannot be empty (owner.name)");
  if (market.description === undefined) top.warn("No marketplace description provided. Adding a description helps users understand what this marketplace offers");
  if (!Array.isArray(market.plugins) || market.plugins.length === 0) top.warn("Marketplace has no plugins defined");
  checkUnknownKeys(market, MARKET_KEYS, top);
  const seen = new Set();
  (Array.isArray(market.plugins) ? market.plugins : []).forEach((entry, i) => {
    const at = say(`plugins[${i}] `);
    if (!isObject(entry)) return at.error("entry must be an object");
    checkPluginName(entry.name, at);
    if (typeof entry.name === "string" && entry.name !== "" && !ID.test(entry.name)) at.error(`Claude Code cannot install plugin "${entry.name}". Each part of a plugin id (plugin@marketplace) may use only the letters a-z and A-Z, digits, ".", "_" and "-", and must start with a letter or digit. Change this entry's "name".`);
    if (seen.has(entry.name)) at.error(`Duplicate plugin name "${entry.name}" found in marketplace`);
    seen.add(entry.name);
    checkEngines(entry.engines, `plugins[${i}].engines`, { error: top.error, warn: at.warn });
    checkUnknownKeys(entry, ENTRY_KEYS, at);
    const dir = checkEntrySource(entry, root, market.metadata?.pluginRoot, at);
    if (dir) checkPluginFolder(dir, entry, say(`plugins[${i}] plugin.json → `), out);
  });
  return out;
}

function checkPluginFolder(dir, entry, say, out) {
  const path = join(dir, ".claude-plugin", "plugin.json");
  if (!existsSync(path)) return; // the manifest is optional: the entry then is the manifest
  const link = symlinkOn(dir, ".claude-plugin/plugin.json");
  if (link) return say.warn(`${link} is or traverses a symlink, so it was not read`);
  const manifest = readManifest(path, out);
  if (!manifest) return;
  out.files.push(`plugin manifest: ${path}`);
  checkManifest(manifest, dir, say);
  if (entry.version !== undefined && manifest.version !== undefined && entry.version !== manifest.version) {
    say.warn(`Entry declares version "${entry.version}" but ${path} says "${manifest.version}". At install time, plugin.json wins`);
  }
}

export function checkPlugin(root) {
  const { errors, warnings } = collect(root);
  return { errors, warnings };
}

function main(argv) {
  const strict = argv.includes("--strict");
  const root = resolve(argv.find((a) => !a.startsWith("--")) ?? REPO);
  const { errors, warnings, files } = collect(root);
  for (const f of files) console.log(`Validating ${f}`);
  for (const w of warnings) console.log(`⚠ ${w}`);
  for (const e of errors) console.log(`✘ ${e}`);
  console.log("An offline check of the documented rules. `claude plugin validate` stays the authority.");
  if (errors.length) {
    console.log("✘ Validation failed");
    return 1;
  }
  if (warnings.length) {
    console.log(`✔ Validation passed with warnings${strict ? " (--strict: warnings fail)" : ""}`);
    return strict ? 1 : 0;
  }
  console.log("✔ Validation passed");
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
