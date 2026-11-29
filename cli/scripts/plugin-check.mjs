#!/usr/bin/env node
// An offline check of the plugin and marketplace manifests against Claude Code's documented rules
// (https://code.claude.com/docs/en/plugins/manifest-reference and .../marketplace-reference).
// It needs no Claude Code and no network. `claude plugin validate` stays the authority: CI runs it on
// both manifests (check-skills.yml), and this catches the same mistakes first, in `pack:check` and `npm test`.
// Usage:  node scripts/plugin-check.mjs [--strict] [marketplace-root]    (--strict fails on warnings, like claude)
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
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
  "source", "category", "tags", "strict", "relevance", "headers", "headersHelper",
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
const CONTROL = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/;
const TS_HOOKS = (path) => `TypeScript hooks check (Claude Code 2.1.323): this plugin has hooks or a mod, which the offline check can't type-check. Run "claude plugin validate ${path} --strict" with Claude Code 2.1.323 or later.`;

// A subset of node-semver ranges: comparator sets joined by `||`, and `a - b`. Claude Code's own parser decides in the end.
const PART = "(?:0|[1-9]\\d*|[xX*])";
const VERSION = `v?${PART}(?:\\.${PART}(?:\\.${PART}(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?)?)?`;
const COMPARATOR = new RegExp(`^(?:[<>]=?|=|\\^|~>?)?${VERSION}$`);
const HYPHEN = new RegExp(`^${VERSION}\\s+-\\s+${VERSION}$`);

export function isVersionRange(value) {
  if (typeof value !== "string") return false;
  return value.split("||").every((set) => {
    const text = set.trim();
    return text !== "" && (HYPHEN.test(text) || text.split(/\s+/).every((token) => COMPARATOR.test(token)));
  });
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

function checkSkillFolders(dir, say) {
  const skills = join(dir, "skills");
  if (!existsSync(skills)) return;
  for (const name of readdirSync(skills)) {
    const folder = join(skills, name);
    if (statSync(folder).isDirectory() && !existsSync(join(folder, "SKILL.md"))) say.error(`skills/${name} has no SKILL.md`);
  }
}

function checkManifest(m, dir, say) {
  if (checkPluginName(m.name, say) && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(m.name)) say.warn(`Plugin name "${m.name}" is not kebab-case`);
  for (const key of ["version", "description", "author"]) if (m[key] === undefined) say.warn(`No ${key} field. Add one so users can tell what they install`);
  if (m.author !== undefined && !(isObject(m.author) && typeof m.author.name === "string" && m.author.name !== "")) say.error("Author name cannot be empty");
  if (m.homepage !== undefined && !URL.canParse(String(m.homepage))) say.error(`homepage must parse as a URL; got ${JSON.stringify(m.homepage)}`);
  checkEngines(m.engines, "engines", say);
  checkUnknownKeys(m, MANIFEST_KEYS, say);
  checkPaths(m, dir, say);
  checkSkillFolders(dir, say);
  if (existsSync(join(dir, "CLAUDE.md"))) say.warn("CLAUDE.md at the plugin root is not loaded as context. Put instructions in a skill");
  if (m.hooks !== undefined || m.types !== undefined || m.experimental !== undefined || existsSync(join(dir, "hooks"))) say.error(TS_HOOKS(dir));
}

function marketplaceNameProblem(name) {
  if (typeof name !== "string" || name === "") return "Marketplace must have a name";
  if (/\s/.test(name)) return 'Marketplace name cannot contain spaces. Use kebab-case (e.g., "my-marketplace")';
  if (CONTROL.test(name)) return "Marketplace name cannot contain control or bidirectional-formatting characters";
  if (/[/\\]/.test(name) || name.includes("..") || name === ".") return 'Marketplace name cannot contain path separators (/ or \\), ".." sequences, or be "."';
  const k = kebab(name);
  const imitates = /(^|-)(claude|anthropic)(-|$)/.test(k) && /(^|-)(official|plugins?|marketplace|skills?|directory|community)(-|$)/.test(k);
  if (RESERVED_MARKETPLACES.has(name) || imitates || /^claudeai-/.test(name) || /[^\x00-\x7f]/.test(name)) return `Marketplace name "${name}" is reserved or impersonates an official Anthropic/Claude marketplace`;
  if (!ID.test(name)) return `Claude Code cannot install plugins from marketplace "${name}". Each part of a plugin id (plugin@marketplace) may use only the letters a-z and A-Z, digits, ".", "_" and "-", and must start with a letter or digit. Change the marketplace's "name".`;
  return undefined;
}

// Returns the plugin folder when the entry's source is a relative path that exists.
function checkEntrySource(entry, root, say) {
  const { source } = entry;
  let problem;
  if (typeof source !== "string") problem = "source is required";
  else if (source.split(/[\\/]/).includes("..")) problem = `source: Path contains "..": ${source}`;
  else if (source !== "." && !source.startsWith("./")) problem = 'source: Invalid string: must start with "./"';
  else if (!existsSync(join(root, source))) problem = `source: Path not found: ${source}`;
  if (problem) say.error(problem);
  return problem ? undefined : join(root, source);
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
    checkEngines(entry.engines, `plugins[${i}].engines`, at);
    checkUnknownKeys(entry, ENTRY_KEYS, at);
    const dir = checkEntrySource(entry, root, at);
    if (dir) checkPluginFolder(dir, entry, say(`plugins[${i}] plugin.json → `), out);
  });
  return out;
}

function checkPluginFolder(dir, entry, say, out) {
  const path = join(dir, ".claude-plugin", "plugin.json");
  if (!existsSync(path)) return; // the manifest is optional: the entry then is the manifest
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
