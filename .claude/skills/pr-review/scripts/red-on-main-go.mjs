// Bounded source inspection only. Go identifiers spell the dashes in AC IDs as underscores.
import { cannotRun } from "./red-on-main-tap.mjs";

export const GO_TEST_FILE = /_test\.go$/;
export const MAX_GO_BYTES = 1024 * 1024;
const DECODE = new TextDecoder("utf-8", { fatal: true });
const IDENTIFIER = /^[\p{L}_][\p{L}\p{Nd}_]*$/u;
const TOKEN = /[ \t\r\n]+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|\/\*|"(?:\\[^\n]|[^"\\\n])*"|'(?:\\[^\n]|[^'\\\n])*'|`[^`]*`|[\p{L}_][\p{L}\p{Nd}_]*|[0-9]+|[-+*/%&|^<>=!~()[\]{}.,;:]/guy;
const TEXT_ID = /\bAC-\d+-\d+\b/g;
const NAME_ID = /AC_(\d+)_(\d+)/g;
const OPEN = { "(": ")", "[": "]", "{": "}" };
const DECLARATIONS = new Set(["import", "const", "var", "type", "func"]);

/** Reads names and comments with enough lexical checks to report broken source instead of partial IDs. */
function idsIn(source) {
  if (source.includes("\0") || source.includes("\uFEFF")) return null;
  const ids = new Set();
  const closes = [];
  let packageTokens = 0;
  let declared = false;
  let end = 0;
  let last, second, third;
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
    if (third === "." && second === "Run" && last === "(" && (token.startsWith('"') || token.startsWith("`"))) {
      for (const [id] of token.matchAll(TEXT_ID)) ids.add(id);
    }
    [third, second, last] = [second, last, token];
  }
  return end === source.length && packageTokens === 2 && closes.length === 0 ? ids : null;
}

export function goRows(path, blob, readError) {
  const file = path.replaceAll("|", "\\|").replace(/[\r\n]/g, " ");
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
