// Which voice the current project writes in (#1111), from [writing] default_voice in the profiles.
//   node .agents/skills/writing-for-people/scripts/resolve-voice.mjs [--json] [--project <dir>]
// Prints "voice: <name> (<source>)" and the voice file to load. Voices live in ~/.onrails/voices/, outside every repo.
// A project's docs/profile.toml decides: a voice name, "neutral", or "home" for the home default. A project that sets
// nothing gets the kit's neutral voice, so a client project never writes in the owner's voice. The project is the
// nearest folder with docs/, from the working directory up to the git top level. Outside a project (none found) the
// home default applies. Any doubt resolves to neutral, with one stderr line that names the setting.
// The script never reads a voice file, so it can never print one. Dependency-free, Node 22+.
import { accessSync, constants, lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { personalProfilePath } from "../../../skills/research/scripts/research-library.mjs";

export const NEUTRAL = fileURLToPath(new URL("../voices/neutral.toml", import.meta.url));
const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;
// The [writing] table, with a quoted name too, as in routing's roles.mjs (#476).
const HEADER = /^\s*\[\s*(?:writing|"writing"|'writing')\s*\]\s*(?:#.*)?$/;
// [[writing]], [writing.<name>], or before any table a dotted key or an inline table: writing set where this reader
// doesn't look. Fail-closed: that profile's value is refused.
const OTHER_WRITING = /^\s*\[\[?\s*(?:writing|"writing"|'writing')\s*(?:\.|\]\])/;
const TOP_WRITING = /^\s*(?:writing|"writing"|'writing')\s*[.=]/;
const PAIR = /^\s*(?:([A-Za-z0-9_-]+)|"([^"\\\n]*)"|'([^'\n]*)')\s*=\s*(.*)$/;
const ESCAPES = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", '"': '"', "\\": "\\" };

// A TOML basic ("...") or literal ('...') string, then an optional comment; null for anything else. From roles.mjs.
function stringValue(raw) {
  const literal = /^'([^'\n]*)'\s*(?:#.*)?$/.exec(raw);
  if (literal) return literal[1];
  const basic = /^"((?:[^"\\\n]|\\.)*)"\s*(?:#.*)?$/.exec(raw);
  if (!basic) return null;
  let bad = false;
  const value = basic[1].replace(/\\(u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8}|.)/g, (_, c) => {
    if (c.length > 1) {
      const point = parseInt(c.slice(1), 16);
      if (point <= 0x10ffff && (point < 0xd800 || point > 0xdfff)) return String.fromCodePoint(point);
    } else if (c in ESCAPES) return ESCAPES[c];
    bad = true;
    return "";
  });
  return bad ? null : value;
}

/**
 * [writing] default_voice in a profile's text: { state: "unset" }, { state: "set", value } or { state: "bad" } when
 * it is not one plain string, is set twice, or writing is set outside the [writing] table.
 */
export function readVoiceSetting(toml) {
  let table = null;
  const found = [];
  for (const line of toml.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) {
      if (OTHER_WRITING.test(line)) return { state: "bad" };
      table = HEADER.test(line) ? "writing" : "other";
      continue;
    }
    if (table === null && TOP_WRITING.test(line)) return { state: "bad" };
    const pair = table === "writing" && PAIR.exec(line);
    if (pair && (pair[1] ?? pair[2] ?? pair[3]) === "default_voice") found.push(stringValue(pair[4].trim()));
  }
  if (found.length === 0) return { state: "unset" };
  return found.length === 1 && found[0] !== null ? { state: "set", value: found[0] } : { state: "bad" };
}

/** What a value may be where it is set: a voice name, "neutral", or "home" in a project only. "home" is never a name. */
const valid = (value, inProject) => (value === "home" ? inProject : SLUG.test(value));

// A plain file's text, or null when it is missing. Anything else odd throws, and the caller falls back to neutral.
function readText(path, io) {
  try {
    if (!statSync(path).isFile()) throw new Error("not a plain file");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  return io.read(path);
}

// The project's docs/profile.toml, only when it is the project's own file: not a link, and not reached through a
// linked docs/ folder. A cloned repo could link it to the reader's home profile to borrow the owner's voice.
function projectText(projectDir, io) {
  const path = join(projectDir, "docs", "profile.toml");
  let stat;
  try {
    stat = lstatSync(path);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  if (!stat.isFile() || realpathSync(path) !== join(realpathSync(projectDir), "docs", "profile.toml")) throw new Error("not the project's own plain file");
  return io.read(path);
}

// True when dir holds name. Anything there that can't be checked counts as there, so the home voice stays out.
const has = (dir, name) => {
  try {
    lstatSync(join(dir, name));
    return true;
  } catch (error) {
    return error.code !== "ENOENT";
  }
};

/** The project folder for start: the nearest folder with docs/, walking up no further than the git top level (a
 * folder with .git) or the filesystem root. null when there is none. */
export function findProject(start) {
  for (let dir = start; ; dir = dirname(dir)) {
    if (has(dir, "docs")) return dir;
    if (has(dir, ".git") || dirname(dir) === dir) return null;
  }
}

// A profile's setting. A read failure is "bad", with the reason: an error code, never the file's contents.
function settingOf(read) {
  try {
    const text = read();
    return text === null ? { state: "unset" } : readVoiceSetting(text);
  } catch (error) {
    return { state: "bad", unreadable: error.code ?? error.message };
  }
}

// The warning for a refused setting: unreadable, or not one of the allowed values.
const refusal = (label, setting, allowed) => (setting.unreadable
  ? `could not read ${label} (${setting.unreadable})`
  : `[writing] default_voice in ${label} is not ${allowed}`);
const NAME = "a voice name (a-z, 0-9 and -, up to 40 characters)";

// The start folder's real path, so a linked folder is walked where it really is: a link from the owner's project into
// a client repo must find the client's docs/, not the owner's. An error code when it can't be resolved.
function realStart(projectDir) {
  try {
    return { path: realpathSync(resolve(projectDir)) };
  } catch (error) {
    return { error: error.code ?? error.message };
  }
}

/**
 * The voice for the project at or above projectDir (findProject): { voice, path, source, warnings }. home: the folder
 * that holds .onrails (the user's home by default). io.read is the one way a profile is opened; tests pass a recorder.
 * Voice files are only checked to exist and be readable, never opened.
 */
export function resolveVoice({ projectDir = ".", home = homedir(), io = { read: (p) => readFileSync(p, "utf8") } } = {}) {
  const profile = personalProfilePath(home);
  const homeLabel = `~/${basename(dirname(profile))}/profile.toml`;
  const voices = join(dirname(profile), "voices");
  const warnings = [];
  const neutral = (source, warning) => {
    if (warning) warnings.push(`resolve-voice.mjs: ${warning}; using neutral.`);
    return { voice: "neutral", path: NEUTRAL, source, warnings };
  };
  const named = (name, source, where) => {
    const path = join(voices, `${name}.toml`);
    try {
      if (!statSync(path).isFile()) throw new Error("not a plain file");
      accessSync(path, constants.R_OK);
    } catch (error) {
      return neutral("fallback", `voice "${name}" set by default_voice in ${where} has no readable ~/${basename(dirname(profile))}/voices/${name}.toml (${error.code ?? error.message})`);
    }
    return { voice: name, path, source, warnings };
  };
  const homeVoice = (via) => {
    const setting = settingOf(() => readText(profile, io));
    const label = via ? `${homeLabel}, via ${via}` : homeLabel;
    if (setting.state === "unset") return neutral(via ? `home sets no voice, via ${via}` : "no voice set");
    if (setting.state === "bad" || !valid(setting.value, false)) return neutral("fallback", refusal(homeLabel, setting, `${NAME} or "neutral"`));
    if (setting.value === "neutral") return neutral(homeLabel);
    return named(setting.value, via ? `home, via ${via}` : `home, ${homeLabel}`, label);
  };
  const start = realStart(projectDir);
  if (start.error) return neutral("fallback", `could not resolve the folder ${projectDir} (${start.error})`);
  const dir = findProject(start.path);
  if (dir === null) return homeVoice(null);
  const setting = settingOf(() => projectText(dir, io));
  if (setting.state === "unset") return neutral("no voice set for this project");
  if (setting.state === "bad" || !valid(setting.value, true)) return neutral("fallback", refusal("docs/profile.toml", setting, `${NAME}, "neutral" or "home"`));
  if (setting.value === "neutral") return neutral("docs/profile.toml");
  if (setting.value === "home") return homeVoice("docs/profile.toml");
  return named(setting.value, "docs/profile.toml", "docs/profile.toml");
}

function main(argv) {
  let json = false, project = ".";
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--json") json = true;
    else if (argv[i] === "--project" && i + 1 < argv.length) project = argv[++i];
    else {
      console.error("Usage: resolve-voice.mjs [--json] [--project <dir>]");
      return 2;
    }
  }
  const r = resolveVoice({ projectDir: project });
  if (json) return console.log(JSON.stringify({ voice: r.voice, path: r.path, source: r.source, warnings: r.warnings })), 0;
  for (const w of r.warnings) console.error(w);
  console.log(`voice: ${r.voice} (${r.source})\n${r.path}`);
  return 0;
}

/** True when node started this file, also through a symlinked file or folder (as in roles.mjs, #506). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`resolve-voice.mjs: ${error.message}`);
    process.exitCode = 1;
  }
}
