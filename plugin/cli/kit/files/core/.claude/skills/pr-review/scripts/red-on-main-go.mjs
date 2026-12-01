// Discovers literal Go AC tests without starting go, so a missing toolchain still gets a row.
export const GO_TEST_FILE = /_test\.go$/;
const TEST_NAME = /^Test(?:$|[^\p{Ll}])/u;
const AC_FUNCTION = /^TestAC_(\d+)_(\d+)_/;
const AC_TITLE = /\bAC-\d+-\d+\b/g;
const IDENT = /^[\p{L}_][\p{L}\p{Nd}_]*$/u;
const TOKENS = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[^\r\n]|[^"\\\r\n])*"|`[^`]*`|'(?:\\[^\r\n]|[^'\\\r\n])*'|[\p{L}_][\p{L}\p{Nd}_]*|\+\+|--|[^\s]/gu;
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

// Find the comma at the end of the name expression without treating a call's own arguments as the callback.
function nameEnd(tokens, start) {
  let depth = 0;
  for (let i = start; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === "," && depth === 0) return i;
    if (token === "(" || token === "[" || token === "{") depth++;
    if (token === ")" || token === "]" || token === "}") depth--;
    if (depth < 0) break;
  }
  return start;
}

const idsIn = (title) => [...(title ?? "").matchAll(AC_TITLE)].map(([id]) => id);

// These literals can identify a computed title for the report, but cannot prove its runtime name.
function titleHints(tokens) {
  const hints = new Map();
  for (let i = 1; i < tokens.length; i++) {
    if (tokens[i] !== "=") continue;
    const variable = tokens[i - (tokens[i - 1] === ":" ? 2 : 1)];
    if (IDENT.test(variable ?? "") && idsIn(literal(tokens[i + 1])).length) {
      if (!hints.has(variable)) hints.set(variable, []);
      hints.get(variable).push(i + 1);
    }
  }
  return hints;
}

function subtest(tokens, i, parent, direct, hints, covered) {
  const start = i + 2;
  const end = nameEnd(tokens, start);
  const title = end === start + 1 ? literal(tokens[start]) : null;
  const ids = new Set();
  for (let at = start; at < end; at++) {
    for (const index of [at, ...(hints.get(tokens[at]) ?? [])]) {
      for (const id of idsIn(literal(tokens[index]))) {
        covered.add(index);
        ids.add(id);
      }
    }
  }
  const name = title === null ? null : goName(title) || "#00";
  let reason;
  if (title === null) reason = "non-literal Go subtest name";
  else if (title.includes("/")) reason = "Go subtest name contains a slash";
  else if (!parent) reason = "Go subtest is inside an unresolved callback";
  else if (tokens[i - 1] !== "." || tokens[i - 2] !== parent.receiver || tokens[i - 3] === ".") reason = "Run receiver is not the test parameter";
  else if (!direct) reason = "Run is not called directly in the test or its literal callback";
  const param = parent && tokens[end + 1] === "func" ? testParam(tokens, end + 2) : null;
  return {
    ...param, ids: [...ids], parent, reason,
    name: parent && name !== null ? `${parent.name}/${name}` : name,
    opaque: !param,
    paramIndex: param ? end + 3 : -1,
  };
}

function describe(target, counts) {
  for (let scope = target; scope; scope = scope.parent) {
    if (scope.reason) return scope.reason;
    // A sibling with the same name or Go's repeated-name suffix can take this match.
    const suffix = /#(?:\d{2}|[1-9]\d{2,})$/.exec(scope.name);
    if (counts.get(scope.name) > 1 || (suffix && counts.has(scope.name.slice(0, suffix.index)))) {
      return `duplicate Go subtest name: ${scope.name}`;
    }
  }
  return null;
}

// A standalone call starts after a block opens or after Go inserts or reads a semicolon.
function startsStatement(text, lexed, i) {
  const prev = lexed[i - 1]?.[0];
  if (prev === "{" || prev === ";") return true;
  if (!prev) return false;
  const terminates = IDENT.test(prev) || /^[0-9"`']/.test(prev) || [")", "]", "}", "++", "--"].includes(prev);
  return terminates && text.slice(lexed[i - 1].index + prev.length, lexed[i].index).includes("\n");
}

function scanTests(text, lexed, tokens) {
  const hints = titleHints(tokens);
  const scopes = [];
  const found = [];
  const counts = new Map();
  const opens = new Map();
  const parameters = new Set();
  const covered = new Set();
  const literals = [];
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const parent = scopes.at(-1);
    const root = scopes[0];
    if (idsIn(literal(token)).length) literals.push({ index: i, root });
    let target;
    if (depth === 0 && token === "func" && TEST_NAME.test(tokens[i + 1] ?? "")) {
      const name = tokens[i + 1];
      const param = testParam(tokens, i + 2);
      const ac = AC_FUNCTION.exec(name);
      if (param) target = { ...param, name, ids: ac ? [`AC-${ac[1]}-${ac[2]}`] : [] };
    } else if (token === "Run" && tokens[i + 1] === "(") {
      const direct = parent?.depth === depth && startsStatement(text, lexed, i - 2);
      target = subtest(tokens, i, parent, direct, hints, covered);
      if (root) root.uncertain ??= target.reason ?? (target.opaque ? "Go subtest has an unresolved callback" : undefined);
    } else if (root && scopes.some((scope) => scope.receiver === token) && tokens[i - 1] !== "." && !parameters.has(i) &&
               (tokens[i + 1] !== "." || tokens[i + 3] !== "(")) {
      root.uncertain ??= "the Go test receiver is used outside its own method calls";
    }
    if (target) {
      if (target.brace !== undefined) {
        target.depth = depth + 1;
        opens.set(target.brace, target);
        parameters.add(target.paramIndex);
      }
      if (target.name && !target.reason) counts.set(target.name, (counts.get(target.name) ?? 0) + 1);
      if (target.ids.length) found.push({ target, root });
    }
    if (token === "{") {
      depth++;
      if (opens.has(i)) scopes.push(opens.get(i));
    } else if (token === "}") {
      if (scopes.at(-1)?.depth === depth) scopes.pop();
      depth--;
    }
  }
  return { found, counts, covered, literals };
}

/** Finds test names and preserves ACs whose exact Go names cannot be established. */
export function goTests(text) {
  const lexed = [...text.matchAll(TOKENS)].filter(([value]) => !value.startsWith("//") && !value.startsWith("/*"));
  const tokens = lexed.map(([value]) => value);
  const { found, counts, covered, literals } = scanTests(text, lexed, tokens);
  for (const check of found) {
    check.reason = describe(check.target, counts);
    if (check.root && check.reason) check.root.uncertain ??= check.reason;
  }
  const checks = found.flatMap(({ target, root, reason }) => target.ids.map((id) => ({
    id, name: target.name, reason: reason ?? root?.uncertain ?? null,
  })));
  for (const { index, root } of literals) {
    if (covered.has(index)) continue;
    for (const id of idsIn(literal(tokens[index]))) {
      checks.push({ id, name: null, reason: root?.uncertain ?? "Go AC literal has no provable test name" });
    }
  }
  return checks;
}
