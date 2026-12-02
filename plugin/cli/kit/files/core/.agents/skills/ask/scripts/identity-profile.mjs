// Strict reader for the TOML shapes the kit's profile uses. An unsupported shape cannot grant an override.
const BASIC = /^"(?:[^"\\\r\n]|\\(?:[btnfr"\\]|u[\da-fA-F]{4}|U[\da-fA-F]{8}))*"/;
const LITERAL = /^'[^'\r\n]*'/;
const WORD = /^[A-Za-z0-9_-]+/;
const DIGITS = String.raw`\d(?:_?\d)*`;
const DECIMAL = String.raw`(?:0|[1-9](?:_?\d)*)(?:\.${DIGITS})?(?:[eE][+-]?${DIGITS})?`;
const SCALAR = new RegExp(String.raw`^(?:true|false|[+-]?(?:${DECIMAL}|inf|nan))(?=[ \t\n#,}\]]|$)`);
const INVALID = () => { throw new SyntaxError("Invalid or unsupported project profile TOML"); };
export const OWNER_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const REPOSITORY_NAME = /^(?!\.+$)[A-Za-z0-9_.-]{1,100}$/;

/** The normalized slug of a GitHub repository, if both components are valid ASCII names. */
export function repositorySlug(value) {
  if (typeof value !== "string") return undefined;
  const [owner, name = "", ...rest] = value.split("/");
  if (rest.length || !OWNER_LOGIN.test(owner) || !REPOSITORY_NAME.test(name)) return undefined;
  return value.toLowerCase();
}

function basicString(token) {
  const strings = /\\(?:U([\da-fA-F]{8})|u([\da-fA-F]{4})|.)/g;
  const json = token.replace(strings, (escape, long, short) => {
    if (!long && !short) return escape;
    const code = Number.parseInt(long ?? short, 16);
    if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) INVALID();
    return JSON.stringify(String.fromCodePoint(code)).slice(1, -1);
  });
  // TOML allows literal tabs in basic strings and JSON requires them to be escaped.
  return JSON.parse(json.replaceAll("\t", "\\t"));
}

const table = (kind) => ({ kind, entries: new Map() });

function childTable(parent, key, kind) {
  if (!parent.entries.has(key)) parent.entries.set(key, table(kind));
  const child = parent.entries.get(key);
  if (!child.entries || (kind === "dotted" && child.kind !== "dotted")) INVALID();
  return child;
}

function assign(parent, keys, value) {
  const at = keys.slice(0, -1).reduce((node, key) => childTable(node, key, "dotted"), parent);
  const last = keys.at(-1);
  if (at.entries.has(last)) INVALID();
  at.entries.set(last, { value });
}

function parser(text) {
  let offset = 0;
  const take = (pattern) => {
    const token = pattern.exec(text.slice(offset))?.[0];
    if (token) offset += token.length;
    return token;
  };
  const spaces = () => take(/^[ \t]+/);
  const comment = () => take(/^#[^\n]*/);
  const need = (pattern) => take(pattern) ?? INVALID();
  const string = () => {
    const basic = take(BASIC);
    if (basic !== undefined) return basicString(basic);
    return take(LITERAL)?.slice(1, -1);
  };
  const keyPath = () => {
    const keys = [];
    do {
      spaces();
      keys.push(string() ?? need(WORD));
      spaces();
    } while (take(/^\./));
    return keys;
  };
  const pair = (at) => {
    const keys = keyPath();
    need(/^=/);
    assign(at, keys, value());
  };
  const arraySpace = () => {
    do { spaces(); comment(); } while (take(/^\n/));
  };
  const array = () => {
    arraySpace();
    while (!take(/^\]/)) {
      value();
      arraySpace();
      if (take(/^\]/)) break;
      need(/^,/);
      arraySpace();
    }
    return null;
  };
  const inline = () => {
    const at = table("inline");
    spaces();
    if (take(/^}/)) return null;
    do { pair(at); spaces(); } while (take(/^,/));
    need(/^}/);
    return null;
  };
  const value = () => {
    spaces();
    const quoted = string();
    if (quoted !== undefined) return quoted;
    if (take(/^\[/)) return array();
    if (take(/^{/)) return inline();
    return need(SCALAR) === "true";
  };
  return { take, spaces, comment, need, keyPath, pair, done: () => offset === text.length };
}

/** The project profile's automation default and explicit identity override, or null for invalid TOML. */
export function readIdentityProfile(source) {
  if (source === null) return null;
  const text = source.replaceAll("\r\n", "\n");
  if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(text)) return null;
  const p = parser(text);
  const root = table("root");
  let current = root;
  try {
    while (!p.done()) {
      p.spaces();
      if (p.take(/^\[/)) {
        const keys = p.keyPath();
        p.need(/^\]/);
        const at = keys.slice(0, -1).reduce((node, key) => childTable(node, key, "implicit"), root);
        current = childTable(at, keys.at(-1), "implicit");
        if (current.kind !== "implicit") INVALID();
        current.kind = "explicit";
      } else if (!p.comment() && !p.done() && !p.take(/^\n/)) {
        p.pair(current);
      } else continue;
      p.spaces();
      p.comment();
      if (!p.done()) p.need(/^\n/);
    }
    const explicit = (name) => {
      const section = root.entries.get(name);
      return section?.kind === "explicit" ? section.entries : undefined;
    };
    const entries = explicit("identity");
    return {
      automation: root.entries.get("defaults")?.entries?.get("automation")?.value,
      allowPersonalLogin: entries?.get("allow_personal_login")?.value === true,
      repository: repositorySlug(entries?.get("repository")?.value),
      // The owner's statement that every account and app with write access is trusted (#1232), for one repository.
      writersTrusted: repositorySlug(explicit("trust")?.get("writers_trusted")?.value),
    };
  } catch {
    return null; // Invalid profile contents grant no override and never appear in output.
  }
}
