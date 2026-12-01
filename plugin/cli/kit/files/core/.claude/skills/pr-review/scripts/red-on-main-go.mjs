// Discovers literal Go AC tests without starting go, so a missing toolchain still gets a row.
export const GO_TEST_FILE = /_test\.go$/;
const TEST_NAME = /^Test(?:$|[^\p{Ll}])/u;
const AC_FUNCTION = /^TestAC_(\d+)_(\d+)_/;
const AC_TITLE = /\bAC-(\d+)-(\d+)\b/;
const TOKENS = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[^\r\n]|[^"\\\r\n])*"|`[^`]*`|'(?:\\[^\r\n]|[^'\\\r\n])*'|[\p{L}_][\p{L}\p{Nd}_]*|[^\s]/gu;
const ESCAPES = { a: "\x07", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v" };

// Go's interpreted strings can contain raw bytes as well as Unicode code points.
function literal(token) {
  if (token?.startsWith("`") && token.length > 1) return token.slice(1, -1).replaceAll("\r", "");
  if (!token?.startsWith('"') || token.length < 2) return null;
  const parts = token.slice(1, -1).match(/[^\\]+|\\(?:x[\da-fA-F]{2}|u[\da-fA-F]{4}|U[\da-fA-F]{8}|[0-7]{3}|.)/g) ?? [];
  return Buffer.concat(parts.map((part) => {
    if (part[0] !== "\\") return Buffer.from(part);
    const c = part[1];
    if (c === "x" || /^[0-7]$/.test(c)) return Buffer.from([parseInt(c === "x" ? part.slice(2) : part.slice(1), c === "x" ? 16 : 8)]);
    if (c === "u" || c === "U") {
      const code = parseInt(part.slice(2), 16);
      return Buffer.from(code <= 0x10ffff ? String.fromCodePoint(code) : "\uFFFD");
    }
    return Buffer.from(ESCAPES[c] ?? c);
  })).toString("utf8");
}

// testing rewrites whitespace and non-printable runes before assigning the slash-delimited name.
const GO_SPACE = /[\t-\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/gu;
const goName = (name) => name.replace(GO_SPACE, "_").replace(/[^\p{L}\p{M}\p{N}\p{P}\p{S}]/gu, (c) => {
  const code = c.codePointAt(0);
  const [prefix, width] = code < 32 || code === 127 ? ["x", 2] : code <= 0xffff ? ["u", 4] : ["U", 8];
  return `\\${ESCAPES.a === c ? "a" : ESCAPES.b === c ? "b" : prefix + code.toString(16).padStart(width, "0")}`;
});

// A test or inline Run callback takes one *testing.T argument. The import may use an alias or a dot.
function testParam(tokens, start) {
  if (tokens[start] !== "(") return null;
  let i = start + 1;
  const receiver = tokens[i] === "*" ? null : tokens[i++];
  if (tokens[i++] !== "*") return null;
  if (tokens[i + 1] === ".") i += 2;
  if (tokens[i++] !== "T") return null;
  if (tokens[i] === ",") i++;
  return tokens[i] === ")" && tokens[i + 1] === "{" ? { receiver, brace: i + 1 } : null;
}

function subtest(tokens, i, scopes) {
  if (tokens[i - 1] === "." || tokens[i + 1] !== "." || tokens[i + 2] !== "Run" || tokens[i + 3] !== "(") return null;
  const parent = scopes.findLast((scope) => scope.receiver && scope.receiver === tokens[i]);
  if (!parent) return null;
  const title = literal(tokens[i + 4]);
  if (title === null || tokens[i + 5] !== ",") return { dynamic: parent.name };
  const name = `${parent.name}/${goName(title) || "#00"}`;
  const param = tokens[i + 6] === "func" ? testParam(tokens, i + 7) : null;
  return { ...param, name, ac: AC_TITLE.exec(title), parent };
}

/** Test names are scoped to their Go functions and the enclosing literal Run callbacks. */
export function goTests(text) {
  const tokens = Array.from(text.matchAll(TOKENS), ([value]) => value).filter((value) => !value.startsWith("//") && !value.startsWith("/*"));
  const scopes = [];
  const found = [];
  const counts = new Map();
  const opens = new Map();
  const dynamic = new Set();
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    let target;
    if (depth === 0 && token === "func" && TEST_NAME.test(tokens[i + 1] ?? "")) {
      const name = tokens[i + 1];
      const param = testParam(tokens, i + 2);
      if (param) target = { ...param, name, ac: AC_FUNCTION.exec(name) };
    } else if (scopes.length) {
      target = subtest(tokens, i, scopes);
    }
    if (target?.dynamic) dynamic.add(target.dynamic);
    else if (target) {
      if (target.brace !== undefined) opens.set(target.brace, target);
      counts.set(target.name, (counts.get(target.name) ?? 0) + 1);
      if (target.ac) found.push(target);
    }
    if (token === "{") {
      depth++;
      const scope = opens.get(i);
      if (scope) scopes.push({ ...scope, depth });
    } else if (token === "}") {
      if (scopes.at(-1)?.depth === depth) scopes.pop();
      depth--;
    }
  }
  return found.map((target) => {
    let ambiguous = false;
    for (let scope = target; scope; scope = scope.parent) {
      // A sibling can take this name through a computed title or Go's suffix for repeated names.
      const suffix = /#(?:\d{2}|[1-9]\d{2,})$/.exec(scope.name);
      ambiguous ||= counts.get(scope.name) > 1 || (suffix && counts.has(scope.name.slice(0, suffix.index))) ||
        (scope.parent && dynamic.has(scope.parent.name));
    }
    return { id: `AC-${target.ac[1]}-${target.ac[2]}`, name: target.name, ambiguous: Boolean(ambiguous) };
  });
}
