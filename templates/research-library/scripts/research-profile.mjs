// The personal profile's [research] settings, and the line reader that strips personal keys from a profile copied into
// a project. Split out of research-library.mjs (#1306). The master is scripts/research-profile.mjs in the kit;
// sync-skills copies it next to every research-library.mjs.
import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseToml, TomlError } from "./prose-toml.mjs";

// The library's name and path are personal: they live in ~/.onrails/profile.toml only, never in a
// project's docs/profile.toml, because a project can be public and the library names a private repo.
export const PERSONAL_KEYS = ["library", "library_path"];
export const PERSONAL_NOTE = "set in your personal profile only";

// One part of a TOML key or table name: bare, a "basic" string (with escapes) or a 'literal' one. A dotted name joins
// parts with dots.
const PART = /(?:"(?:[^"\\\n]|\\.)*"|'[^'\n]*'|[A-Za-z0-9_-]+)/.source;
const DOTTED = `${PART}(?:\\s*\\.\\s*${PART})*`;
const HEADER = new RegExp(`^\\s*\\[\\[?\\s*(${DOTTED})\\s*\\]\\]?\\s*(?:#.*)?$`);
const KEY = new RegExp(`^\\s*(${DOTTED})\\s*=`);
const VALUE = /^\s*("((?:[^"\\]|\\.)*)"|'([^']*)'|[^#\s]*)/;
const ESCAPES = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", '"': '"', "\\": "\\" };

// A basic string's escapes decoded, so an escaped letter in a key or table name reads as that letter (#1111).
const decodeEscapes = (text) => text.replace(/\\(u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8}|.)/g, (raw, c) => {
  if (c.length === 1) return ESCAPES[c] ?? raw;
  const point = parseInt(c.slice(1), 16);
  return point <= 0x10ffff && (point < 0xd800 || point > 0xdfff) ? String.fromCodePoint(point) : raw;
});

/** The parts of a dotted TOML name, each unquoted and decoded. */
function nameParts(dotted) {
  return [...dotted.matchAll(new RegExp(PART, "g"))].map(([p]) => {
    if (p.startsWith('"')) return decodeEscapes(p.slice(1, -1));
    return p.startsWith("'") ? p.slice(1, -1) : p;
  });
}

// A multi-line string's closing quotes: three or more of its quote, so up to two quotes can end its text.
function closeMultiline(text, i, quote) {
  let j = i;
  while (text[j] === quote) j++;
  return j - i >= 3 ? j : -1;
}

// Where a value stands after `text`: open brackets and braces, and an open multi-line string. Strings and comments are
// skipped, so a bracket inside them never counts. A one-line string left open ends with its line, as TOML has it.
function scanValue(text, { depth, str }) {
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (str) {
      if (str === '"' && c === "\\") { i += 2; continue; }
      const end = c === str ? closeMultiline(text, i, str) : -1;
      if (end >= 0) str = null;
      i = end >= 0 ? end : i + 1;
    } else if (c === "#") {
      break;
    } else if ((c === '"' || c === "'") && text.startsWith(c.repeat(3), i)) {
      str = c; i += 3;
    } else if (c === '"' || c === "'") {
      const close = new RegExp(c === '"' ? '^"(?:[^"\\\\]|\\\\.)*"' : "^'[^']*'").exec(text.slice(i));
      i += close ? close[0].length : text.length;
    } else {
      if (c === "[" || c === "{") depth++;
      if (c === "]" || c === "}") depth--;
      i++;
    }
  }
  return { depth, str };
}

// Each line of a TOML file with the [section] it sits in, its key's parts and a flat value. Lines end in \n or \r\n:
// the \r is set aside before any match and kept for the output, so a Windows-saved profile reads the same (#1111).
// A value over several lines (an array, a multi-line string) gives its later lines `owner`, the index of the key's line,
// and they are never read as a header or a key (#2293).
function tomlLines(toml) {
  let section = "", open = null, owner;
  return toml.split("\n").map((line, index) => {
    const bare = line.endsWith("\r") ? line.slice(0, -1) : line;
    const eol = line.slice(bare.length);
    if (open) {
      open = scanValue(bare, open);
      const at = owner;
      if (open.depth <= 0 && !open.str) open = null;
      return { line, eol, section, owner: at };
    }
    const header = HEADER.exec(bare);
    if (header) section = nameParts(header[1]).join(".");
    const kv = header ? null : KEY.exec(bare);
    const keyPath = kv ? nameParts(kv[1]) : undefined;
    const rest = kv ? bare.slice(kv[0].length) : "";
    const value = kv ? VALUE.exec(rest) : null;
    if (kv) {
      const after = scanValue(rest, { depth: 0, str: null });
      if (after.depth > 0 || after.str) { open = after; owner = index; }
    }
    return {
      line, eol, section, keyPath, header: Boolean(header),
      key: keyPath?.length === 1 ? keyPath[0] : undefined,
      value: value ? (value[2] ?? value[3] ?? value[1]) : undefined,
    };
  });
}

/** The [research] library or library_path values set in a TOML text, as { key: value }; empty ones left out. */
export function personalValues(toml) {
  const found = {};
  for (const l of tomlLines(toml)) if (l.section === "research" && PERSONAL_KEYS.includes(l.key) && l.value) found[l.key] = l.value;
  return found;
}

// [writing] default_voice names the owner's own voice (#1111), so a copy into a project, maybe a client's, never
// carries it. Every spelling goes: quoted or escaped table and key names, and at the top level a dotted key or an
// inline table.
export const VOICE_NOTE = "default_voice: not copied from your personal profile; set it per project";
const voiceLine = (l) => l.keyPath !== undefined && ((l.section === "writing" && l.key === "default_voice")
  || (l.section === "" && (l.key === "default_voice" || l.keyPath[0] === "writing")));

/** A profile fit for a project: [research] library and library_path, [me] input (#457) and [writing] default_voice
 * (#1111) replaced by a comment, and [research] restricted (#2293) by a comment with every line of its value dropped. */
export function stripPersonal(toml) {
  const personal = (l) => (l.section === "research" && PERSONAL_KEYS.includes(l.key)) || (l.section === "me" && l.key === "input");
  const lines = tomlLines(toml);
  const restricted = restrictedStarts(lines);
  const out = [];
  lines.forEach((l, i) => {
    if (restricted.has(i)) out.push(`# ${RESTRICTED_NOTE}${l.eol}`);
    else if (l.owner !== undefined) { if (!restricted.has(l.owner)) out.push(l.line); }
    else out.push(voiceLine(l) ? `# ${VOICE_NOTE}${l.eol}` : personal(l) ? `# ${l.key}: ${PERSONAL_NOTE}${l.eol}` : l.line);
  });
  return out.join("\n");
}

/** The personal profile's path: ~/.onrails/profile.toml, or ~/.ai-dev-workflow/ while only that exists. */
export function personalProfilePath(home = homedir()) {
  const now = join(home, ".onrails"), old = join(home, ".ai-dev-workflow");
  return join(!existsSync(now) && existsSync(old) ? old : now, "profile.toml");
}

const notRegular = "Make docs/profile.toml a regular file before starting research.";

/** A project's docs/profile.toml as { bytes }, { absent } or { setup }. A FIFO or device could block a plain read
 * forever (#1306): only a regular file is read, checked before opening (lstat) and on the opened handle (fstat), and
 * the open never waits for a writer. */
export function profileBytes(path) {
  try {
    const link = lstatSync(path);
    if (!link.isFile() && !link.isSymbolicLink()) return { setup: notRegular };
  } catch (err) {
    if (err.code === "ENOENT") return { absent: true };
    return { setup: `Make docs/profile.toml readable before starting research (${err.code}).` };
  }
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
    if (!fstatSync(fd).isFile()) return { setup: notRegular };
    return { bytes: readFileSync(fd) };
  } catch (err) {
    // lstat found the path, so ENOENT here is a symlink to nothing: a profile that is there but can't be read (#1352).
    const why = err.code === "ENOENT" ? "it links to a file that isn't there" : err.code;
    return { setup: `Make docs/profile.toml readable before starting research (${why}).` };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** [research] library and library_path from the personal profile. A project's own value is ignored, with a warning.
 * A project profile that can't be read safely adds { setup }. */
export function readLibrarySetting({ home, projectDir } = {}) {
  const path = personalProfilePath(home);
  const values = existsSync(path) ? personalValues(readFileSync(path, "utf8")) : {};
  const result = { library: values.library ?? "", library_path: values.library_path ?? "", warnings: [] };
  const project = projectDir && join(projectDir, "docs", "profile.toml");
  const read = project ? profileBytes(project) : { absent: true };
  if (read.setup) return { ...result, setup: read.setup };
  if (read.bytes && Object.keys(personalValues(read.bytes.toString("utf8"))).length) {
    result.warnings.push(`${project} sets [research] library or library_path. Ignored: they belong in ${path} only. Delete them from the project.`);
  }
  return result;
}

// [research] restricted (#2271) names terms that must never reach a public repo. Like the library, the list lives in
// the personal profile only: a list in a project would itself leak the terms. No message here quotes a profile's text.
const isTable = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
export const RESTRICTED_NOTE = "restricted: set in your personal profile only; a project copy would show its terms";

const inRestrictedTable = (section) => section === "research.restricted" || section.startsWith("research.restricted.");

// A top-level `research = { ... }` sets restricted when its value does. Read on its own; a value that can't be read
// counts as setting it, so a copy drops rather than keeps it.
function inlineSetsRestricted(lines, start) {
  let end = start + 1;
  while (lines[end]?.owner === start) end++;
  try {
    const research = parseToml(lines.slice(start, end).map((l) => l.line).join("\n")).research;
    return !isTable(research) || research.restricted !== undefined;
  } catch {
    return true;
  }
}

// The indexes of the lines that start [research] restricted: as a key in [research], a dotted key or an inline table at
// the top, or a [research.restricted] table and its keys. A start line's value may go on over the lines it owns.
function restrictedStarts(lines) {
  const starts = new Set();
  lines.forEach((l, i) => {
    if (l.header && inRestrictedTable(l.section)) starts.add(i);
    if (l.owner !== undefined || l.keyPath === undefined) return;
    const [first, second] = l.keyPath;
    const top = l.section === "" && first === "research"
      && (second === "restricted" || (l.keyPath.length === 1 && inlineSetsRestricted(lines, i)));
    if (top || (l.section === "research" && first === "restricted") || inRestrictedTable(l.section)) starts.add(i);
  });
  return starts;
}

/** Whether a TOML text sets [research] restricted, in any spelling (#2293). Never says which terms. */
export function setsRestricted(toml) {
  return restrictedStarts(tomlLines(toml)).size > 0;
}

// The personal list as { terms } or, when it can't be read, { unreadable: <why> }. No profile can't be read either.
function personalRestricted(path) {
  const read = profileBytes(path);
  if (read.absent) return { unreadable: `there is no personal profile at ${path}` };
  if (read.setup) return { unreadable: `${path} can't be read safely` };
  let research;
  try {
    research = parseToml(new TextDecoder("utf-8", { fatal: true }).decode(read.bytes)).research;
  } catch (err) {
    // The line number only: the rest of a TOML error can quote the profile.
    const where = err instanceof TomlError ? ` (${err.message.split(":")[0]})` : "";
    return { unreadable: `${path} is not valid UTF-8 TOML${where}` };
  }
  if (research === undefined) return { terms: [] };
  if (!isTable(research)) return { unreadable: `[research] in ${path} is not a table` };
  const list = research.restricted ?? [];
  if (!Array.isArray(list) || !list.every((term) => typeof term === "string")) {
    return { unreadable: `[research] restricted in ${path} is not a list of strings` };
  }
  return { terms: list };
}

/** [research] restricted from the personal profile, as { terms, warnings } or { unreadable, warnings }. A project's
 * own list is ignored, with a warning. */
export function readRestricted({ home, projectDir } = {}) {
  const path = personalProfilePath(home);
  const warnings = [];
  const project = projectDir && join(projectDir, "docs", "profile.toml");
  const read = project ? profileBytes(project) : {};
  if (read.bytes && setsRestricted(read.bytes.toString("utf8"))) {
    warnings.push(`${project} sets [research] restricted. Ignored: move it to ${path}. A list in a project shows the terms to everyone who can read it.`);
  }
  return { ...personalRestricted(path), warnings };
}
