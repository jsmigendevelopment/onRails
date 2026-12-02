// Bounded source inspection only. Go identifiers spell the dashes in AC IDs as underscores.
import { isUtf8 } from "node:buffer";
import { cannotRun } from "./red-on-main-tap.mjs";

const MAX_GO_BYTES = 1024 * 1024;
const DECODE = new TextDecoder("utf-8", { fatal: true });
const IDENTIFIER = /^[\p{L}_][\p{L}\p{Nd}_]*$/u;
const TOKEN = /[ \t\r\n]+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|\/\*|"(?:\\[^\n]|[^"\\\n])*"|'(?:\\[^\n]|[^'\\\n])*'|`[^`]*`|[\p{L}_][\p{L}\p{Nd}_]*|[0-9]+|[-+*/%&|^<>=!~()[\]{}.,;:]/guy;
const TEXT_ID = /\bAC-\d+-\d+\b/g;
const NAME_ID = /AC_(\d+)_(\d+)/g;
const OPEN = { "(": ")", "[": "]", "{": "}" };
const DECLARATIONS = new Set(["import", "const", "var", "type", "func"]);
const STRING_PART = /[^\\]+|\\([abfnrtv\\"]|[0-7]{3}|x[\da-fA-F]{2}|u[\da-fA-F]{4}|U[\da-fA-F]{8})?/g;
const ESCAPES = { a: 7, b: 8, f: 12, n: 10, r: 13, t: 9, v: 11, "\\": 92, '"': 34 };

function decodeString(literal) {
  const body = literal.slice(1, -1);
  if (literal.startsWith("`")) return body.replaceAll("\r", "");
  // Go's hex and octal byte escapes can form UTF-8 together with adjacent escapes.
  const bytes = Buffer.alloc(Buffer.byteLength(body));
  let offset = 0;
  for (const [part, escape] of body.matchAll(STRING_PART)) {
    if (!part.startsWith("\\")) {
      offset += bytes.write(part, offset);
      continue;
    }
    if (!escape) return null;
    if (Object.hasOwn(ESCAPES, escape)) {
      bytes[offset++] = ESCAPES[escape];
    } else if (escape.startsWith("u") || escape.startsWith("U")) {
      const point = Number.parseInt(escape.slice(1), 16);
      if (point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) return null;
      offset += bytes.write(String.fromCodePoint(point), offset);
    } else {
      const byte = escape.startsWith("x") ? Number.parseInt(escape.slice(1), 16) : Number.parseInt(escape, 8);
      if (byte > 255) return null;
      bytes[offset++] = byte;
    }
  }
  return bytes.toString("utf8", 0, offset);
}

/** Reads names and comments with enough lexical checks to report broken source instead of partial IDs. */
function idsIn(source) {
  if (source.includes("\0") || source.includes("\uFEFF")) return null;
  const ids = new Set();
  const closes = [];
  let packageTokens = 0;
  let declared = false;
  let end = 0;
  let last, second;
  let runName;
  for (const [token] of source.matchAll(TOKEN)) {
    end += token.length;
    if (/^[ \t\r\n]/.test(token)) continue;
    if (token === "/*") return null;
    if (token.startsWith("//") || token.startsWith("/*")) {
      for (const [id] of token.matchAll(TEXT_ID)) ids.add(id);
      continue;
    }
    if (packageTokens < 2) {
      if (packageTokens === 0 ? token !== "package" : !IDENTIFIER.test(token)) return null;
      packageTokens++;
    } else if (!declared && token !== ";") {
      if (!DECLARATIONS.has(token)) return null;
      declared = true;
    }
    if (Object.hasOwn(OPEN, token)) closes.push(OPEN[token]);
    if ([")", "]", "}"].includes(token) && closes.pop() !== token) return null;
    if (last === "func" && token.startsWith("Test")) {
      for (const [, issue, check] of token.matchAll(NAME_ID)) ids.add(`AC-${issue}-${check}`);
    }
    if (runName) {
      if (!runName.literal && token === "(") runName.wrappers++;
      else if (!runName.literal && (token.startsWith('"') || token.startsWith("`"))) runName.literal = token;
      else if (runName.literal && token === ")" && runName.wrappers > 0) runName.wrappers--;
      else {
        if (runName.literal && token === "," && runName.wrappers === 0) {
          const name = decodeString(runName.literal);
          if (name === null) return null;
          for (const [id] of name.matchAll(TEXT_ID)) ids.add(id);
        }
        runName = undefined;
      }
    }
    if (second === "." && last === "Run" && token === "(") runName = { wrappers: 0, literal: null };
    [second, last] = [last, token];
  }
  return end === source.length && packageTokens === 2 && closes.length === 0 ? ids : null;
}

function displayPath(path) {
  if (isUtf8(path)) return path.toString("utf8");
  // Leave valid UTF-8 sequences readable while escaping each invalid byte.
  const nonAscii = /[\xc2-\xdf][\x80-\xbf]|[\xe0-\xef][\x80-\xbf]{2}|[\xf0-\xf4][\x80-\xbf]{3}|[\x80-\xff]/g;
  return path.toString("latin1").replace(nonAscii, (part) => {
    const bytes = Buffer.from(part, "latin1");
    if (isUtf8(bytes)) return bytes.toString("utf8");
    return Array.from(bytes, (byte) => "\\x" + byte.toString(16).toUpperCase()).join("");
  });
}

function goRows(path, blob, readError) {
  const file = displayPath(path).replaceAll("|", "\\|").replace(/[\r\n]/g, " ");
  const row = (id, why) => ({ id, path: file, result: cannotRun(why) });
  if (readError) return [row("—", readError)];
  let source;
  try {
    source = DECODE.decode(blob);
  } catch {
    return [row("—", "Go test file is not valid UTF-8")];
  }
  let ids;
  try {
    ids = idsIn(source);
  } catch {
    return [row("—", "could not parse Go test file")];
  }
  if (!ids) return [row("—", "could not parse Go test file")];
  return Array.from(ids, (id) => row(id, "Go AC tests aren't run yet (#1215)"));
}

function readGo(path, mode, oid, git) {
  const unreadable = () => goRows(path, null, "could not read Go test file");
  if (mode !== "100644" && mode !== "100755") return unreadable();
  const size = git(["cat-file", "-s", oid]);
  if (size === null) return unreadable();
  if (Number(size) > MAX_GO_BYTES) return goRows(path, null, "Go test file is too large (limit 1 MiB)");
  const blob = git(["cat-file", "blob", oid], { buffer: true, maxBuffer: MAX_GO_BYTES });
  return blob === null ? unreadable() : goRows(path, blob);
}

/** Records a failed JS fixture read for a Go path, reusing any existing discovery failure for that file. */
export function recordUnreadableGoFixture(go, path) {
  if (!path.endsWith("_test.go")) return false;
  const bytes = Buffer.from(path);
  const key = bytes.toString("hex");
  const rows = go.get(key) ?? [];
  if (!rows.some((row) => row.id === "—")) go.set(key, rows.concat(goRows(bytes, null, "could not read Go test file")));
  return true;
}

/** Plans Go rows from Git's raw, NUL-delimited diff of Go test paths, with renames disabled. */
export function discoverGoTests(diff, git) {
  const go = new Map();
  for (let start = 0; start < diff.length;) {
    const headerEnd = diff.indexOf(0, start);
    if (headerEnd <= start) return null;
    const pathEnd = diff.indexOf(0, headerEnd + 1);
    if (pathEnd <= headerEnd + 1) return null;
    const [, mode, , oid] = diff.toString("ascii", start, headerEnd).split(" ");
    const bytes = diff.subarray(headerEnd + 1, pathEnd);
    // The object ID is tied to this exact byte path in the diff, so it never needs to round-trip through a string.
    const rows = readGo(bytes, mode, oid, git);
    if (rows.length) go.set(bytes.toString("hex"), rows);
    start = pathEnd + 1;
  }
  return go;
}
