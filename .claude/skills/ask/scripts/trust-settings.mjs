import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";

const ENV_NAME = "ONRAILS_TRUSTED_ACCOUNTS";
const AGENT_SETTINGS = [".claude/settings.json", ".claude/settings.local.json", ".codex/config.toml"];
const isEnvName = (key) => (process.platform === "win32" ? key.toUpperCase() : key) === ENV_NAME;

// TOML's assignment keys can be bare, literal, or basic strings. Consume comments and whole strings
// first so that an assignment inside a value isn't taken for a real key.
const TOML_TOKENS = /#[^\r\n]*|"""(?:\\[\s\S]|"(?!"")|[^"\\])*"{3,5}|'''(?:'(?!'')|[^'])*'{3,5}|"(?:\\[^\r\n]|[^"\\\r\n])*"|'[^'\r\n]*'|[A-Za-z0-9_-]+|[ \t]+|[\s\S]/g;

function tomlKey(token) {
  if (token.startsWith("'")) return token.slice(1, -1);
  if (!token.startsWith('"')) return token;
  return token.slice(1, -1).replace(/\\(?:u([\da-fA-F]{4})|U([\da-fA-F]{8})|.)/g,
    (escape, short, long) => short || long ? String.fromCodePoint(parseInt(short ?? long, 16)) : escape);
}

function tomlSetsEnv(text) {
  let previous = "";
  for (const [token] of text.matchAll(TOML_TOKENS)) {
    if (/^[ \t]+$/.test(token)) continue;
    if (token === '"' || token === "'") return true; // An unclosed string leaves provenance unknown.
    if (token === "=" && isEnvName(tomlKey(previous))) return true;
    previous = token;
  }
  return false;
}

function fileMaySetEnv(file) {
  try {
    lstatSync(file);
  } catch (error) {
    return error.code !== "ENOENT";
  }
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
    if (!fstatSync(fd).isFile()) return true;
    const text = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(fd));
    return file.endsWith(".toml") ? tomlSetsEnv(text) : Object.keys(JSON.parse(text)?.env ?? {}).some(isEnvName);
  } catch {
    return true; // A setting that existed at lookup but can't be read or decoded cannot vouch for the environment.
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function settingsRoot(cwd) {
  const ceilings = (process.env.GIT_CEILING_DIRECTORIES ?? "").split(delimiter);
  for (let dir = cwd; ; dir = dirname(dir)) {
    for (const marker of [".git", ".onrails"]) {
      try {
        lstatSync(join(dir, marker));
        return dir;
      } catch (error) {
        if (error.code !== "ENOENT") return null;
      }
    }
    if (dirname(dir) === dir || ceilings.includes(dirname(dir))) return null;
  }
}

/** True if the checkout could have supplied its own approval environment variable. */
export function settingsSetEnv(cwd, dirs) {
  cwd = resolve(cwd);
  const roots = dirs ?? [settingsRoot(cwd)];
  if (roots.includes(null)) return true;
  return [...new Set([cwd, ...roots])]
    .some((dir) => AGENT_SETTINGS.some((name) => fileMaySetEnv(join(dir, name))));
}
