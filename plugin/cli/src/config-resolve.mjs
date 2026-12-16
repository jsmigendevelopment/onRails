// The settings a project resolves to, merged one key at a time across three layers (#1457, child of #124): the project's
// docs/profile.toml wins over your ~/.onrails/profile.toml, which wins over the kit's profile template. A blank value
// counts as not set, as latest.mjs reads it. Reads `key = value` lines in a [section]: "strings", true/false and whole
// numbers, the shapes the template uses (#708). Arrays, inline tables and tables inside tables are not read. Lines inside
// a multi-line string or a multi-line array are skipped, so they never open a section or give a value.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { homedir } from "node:os";
import { toNative } from "./files.mjs";
import { loadKit } from "./kit.mjs";
import { TEMPLATE, profilePath } from "./profile.mjs";

// What follows a value on its line: nothing, or a # comment.
const TAIL = String.raw`\s*(?:#.*)?$`;
const STRING = new RegExp(String.raw`^"((?:[^"\\]|\\.)*)"${TAIL}`);
const LITERAL = new RegExp(String.raw`^'([^']*)'${TAIL}`);
const BARE = new RegExp(String.raw`^(true|false|[+-]?\d+)${TAIL}`);

// The text a value stands for, or null when it isn't a shape this reads (or holds a control character, which would
// break the one printed line).
function readValue(text) {
  let value = null;
  const quoted = STRING.exec(text);
  if (quoted) {
    try {
      value = JSON.parse(`"${quoted[1]}"`);
    } catch {
      return null; // an escape TOML has and JSON hasn't, e.g. \U0001F600: not read
    }
  } else if (LITERAL.test(text)) {
    value = LITERAL.exec(text)[1];
  } else if (BARE.test(text)) {
    value = BARE.exec(text)[1];
  }
  return value === null || /[\u0000-\u0008\u000a-\u001f\u007f]/.test(value) ? null : value;
}

// How much a line opens (+) or closes (-) of a multi-line array: [ and ] outside "strings", 'literals' and a # comment.
function bracketChange(text) {
  let change = 0;
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && quote === '"') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "#") break;
    else if (ch === "[") change++;
    else if (ch === "]") change--;
  }
  return change;
}

// True when `text` holds the `"""` or `'''` that ends a multi-line string. In a basic string a backslash escapes the next
// character, so \""" is a quote and two more quotes, not the end. A literal (''') string has no escapes.
function closesString(text, closing) {
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\" && closing === '"""') i++;
    else if (text.startsWith(closing, i)) return true;
  }
  return false;
}

// A `key = value` line with a bare or quoted key: what follows the `=`.
const ANY_PAIR = /^(?:[A-Za-z0-9_.-]+|"[^"]*"|'[^']*')\s*=\s*(.*)$/;
const PAIR = /^([A-Za-z0-9_-]+)\s*=\s*(.*)$/;

/** Every `key = value` line inside a [section] of a profile, in file order: [section.key, value] (value null: not a shape this reads). */
export function entries(toml) {
  const found = [];
  let current = null;
  let closing = null; // the """ or ''' that ends the multi-line string we are inside
  let depth = 0; // how many [ of a multi-line array are still open
  for (const raw of toml.split(/\r?\n/)) {
    const line = raw.trim();
    if (closing) {
      if (closesString(line, closing)) closing = null;
      continue;
    }
    if (depth > 0) {
      depth = Math.max(0, depth + bracketChange(line));
      continue;
    }
    if (line.startsWith("[")) {
      const header = /^\[\s*([^[\]]*?)\s*\]\s*(?:#.*)?$/.exec(line);
      current = header ? header[1].replace(/\s*\.\s*/g, ".") : null; // [[array tables]] and odd headers open no section
      continue;
    }
    const pair = current === null ? null : PAIR.exec(line);
    if (pair) found.push([`${current}.${pair[1]}`, readValue(pair[2])]);
    const rest = ANY_PAIR.exec(line)?.[1];
    if (rest === undefined) continue;
    const opener = /^("""|''')/.exec(rest)?.[1];
    if (opener && !closesString(rest.slice(3), opener)) closing = opener;
    else if (rest.startsWith("[")) depth = Math.max(0, bracketChange(rest));
  }
  return found;
}

// A profile's text, or null when the file isn't there. Any other failure (a folder, no rights) is the caller's to see.
function readLayer(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
}

/** Every setting the three layers give: a Map of section.key to { value, layer }, the first layer with a non-blank value winning (value null: set in a form this doesn't read). With `only`, layers are read until that key has a value, so a later layer that can't be read never stops an earlier answer. */
export function resolveSettings(dir = ".", { home = homedir(), kitDir, only } = {}) {
  const layers = [
    ["project", () => readLayer(toNative(resolve(dir), "docs/profile.toml"))],
    ["personal", () => readLayer(profilePath(home))],
    ["kit default", () => loadKit(kitDir).readCore(TEMPLATE).toString("utf8")],
  ];
  const settings = new Map();
  for (const [layer, read] of layers) {
    if (only !== undefined && settings.has(only)) break;
    const toml = read();
    for (const [name, value] of toml === null ? [] : entries(toml)) {
      if (value !== "" && !settings.has(name)) settings.set(name, { value, layer });
    }
  }
  return settings;
}
