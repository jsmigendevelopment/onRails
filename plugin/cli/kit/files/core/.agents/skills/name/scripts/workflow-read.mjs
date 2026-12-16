// A small reader of GitHub Actions YAML for ci = "actions" repos, enough for the seven rules of actions-audit.mjs
// (#1451). It only reads text: nothing in a file is run or evaluated. A form it can't read safely (a tab in the indent, an anchor, an
// alias, a tag, a merge key, a duplicate key, a second document, a nested flow value) throws a ParseError, so the audit
// stops with exit 2 and never passes a file it didn't understand.

export class ParseError extends Error {
  constructor(line, why) {
    super(why);
    this.line = line;
  }
}

// `key: value` or `key:`, the key plain or quoted. A colon counts only when a space or the line's end follows it.
const KEY = /^("[^"]*"|'[^']*'|[^\s"'#[\]{}&*!|>%@`-][^:]*?|-[^\s:][^:]*?)\s*:(?:\s+(.*))?$/;
const BLOCK = /^[|>][-+0-9]*$/;

export const unquote = (s) => (/^(["']).*\1$/.test(s) ? s.slice(1, -1) : s);
const indentOf = (line) => /^ */.exec(line)[0].length;

// A quote opens a quoted value only where a value starts: the line's start, after `- ` or `: `, or after a flow `[`,
// `{` or `,`. Inside a plain value a quote is just a character, so `echo 'a # b'` ends at the `#`, as YAML reads it.
const opensValue = (text, i) => /(?:^|(?:^|\s)-\s+|:\s+|[[{,]\s*)$/.test(text.slice(0, i));

/**
 * The line without its comment: a `#` at its start or after a space, outside a quoted value. `\"` escapes inside double
 * quotes and `''` inside single quotes. A quoted value that runs past its line throws: this reader reads one line at a
 * time, and a cut there would hide what GitHub evaluates.
 */
function stripComment(text, n) {
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote === '"') {
      if (c === "\\") i++;
      else if (c === '"') quote = null;
    } else if (quote === "'") {
      if (c === "'" && text[i + 1] === "'") i++;
      else if (c === "'") quote = null;
    } else if ((c === '"' || c === "'") && opensValue(text, i)) quote = c;
    else if (c === "#" && (i === 0 || /\s/.test(text[i - 1]))) return text.slice(0, i);
  }
  if (quote) throw new ParseError(n, "a quoted value that doesn't close on its line");
  return text;
}

function refuseUnsafe(n, text) {
  if (/^[&*!]/.test(text) || /(?:^|\s)[&*][\w-]+\s*$/.test(text)) throw new ParseError(n, "an anchor, alias or tag");
  if (/^<<\s*:/.test(text)) throw new ParseError(n, "a merge key (<<)");
  if (/^[?:](?:\s|$)/.test(text)) throw new ParseError(n, "an explicit key (? or :)");
}

/**
 * The file as a tree. Each node: { key, value, line, end, indent, item, children, block }. An item node (`- `) has
 * key null. `lines[i]` is what GitHub evaluates on line i + 1: the structure line without its comment, and a block
 * scalar's lines whole, since `${{ }}` runs even in a shell comment.
 */
export function readYaml(text) {
  const raw = text.split(/\r?\n/);
  const lines = raw.slice();
  const root = { key: null, value: "", line: 0, end: raw.length, indent: -1, item: false, children: [] };
  const stack = [root];
  let block = null;
  let started = false;
  const touch = (n) => stack.forEach((node) => (node.end = n));
  const attach = (node) => {
    const parent = stack.at(-1);
    if (node.key !== null && parent.children.some((c) => c.key === node.key)) throw new ParseError(node.line, `a duplicate key (${node.key})`);
    parent.children.push(node);
    stack.push(node);
  };
  for (let i = 0; i < raw.length; i++) {
    const n = i + 1;
    if (block) {
      if (!raw[i].trim() || indentOf(raw[i]) > block.indent) {
        block.block.push(raw[i]);
        touch(n);
        continue;
      }
      block = null;
    }
    const lead = /^[ \t]*/.exec(raw[i])[0];
    const body = stripComment(raw[i].slice(lead.length), n).trimEnd();
    lines[i] = body;
    if (!body) continue;
    if (lead.includes("\t")) throw new ParseError(n, "a tab in the indent");
    if (/^(?:---|\.\.\.)$/.test(body)) {
      if (started) throw new ParseError(n, "a second YAML document");
      continue;
    }
    if (body.startsWith("%")) throw new ParseError(n, "a YAML directive");
    started = true;
    let col = lead.length;
    let rest = body;
    // Each `- ` opens an item. `steps:` may hold items at its own indent, so an item pops only past a key that has a value.
    while (/^-(?:\s|$)/.test(rest)) {
      while (stack.at(-1).indent > col || (stack.at(-1).indent === col && (stack.at(-1).item || stack.at(-1).value !== ""))) stack.pop();
      attach({ key: null, value: "", line: n, end: n, indent: col, item: true, children: [] });
      const mark = /^-\s*/.exec(rest)[0].length;
      col += mark;
      rest = rest.slice(mark);
    }
    if (!rest) {
      touch(n);
      continue;
    }
    refuseUnsafe(n, rest);
    const key = KEY.exec(rest);
    if (key) {
      while (stack.at(-1).indent >= col) stack.pop();
      const value = (key[2] ?? "").trim();
      refuseUnsafe(n, value);
      if (/^[[{]/.test(value)) flow(value, n);
      const node = { key: unquote(key[1].trim()), value: BLOCK.test(value) ? "" : value, line: n, end: n, indent: col, item: false, children: [] };
      attach(node);
      if (BLOCK.test(value)) block = Object.assign(node, { block: [] });
    } else {
      const top = stack.at(-1);
      // An item's plain value, or a plain value wrapped onto a deeper line. A flow map item (`- {uses: x}`) would keep
      // its keys out of the tree, so it throws.
      if (top.item && rest.startsWith("{")) throw new ParseError(n, "a flow map as a list item");
      if (top.item && rest.startsWith("[")) flow(rest, n);
      if (top.item && top.line === n && !top.children.length) top.value = rest;
      else if (top.indent < col && top !== root && top.value !== "") top.value += ` ${rest}`;
      else throw new ParseError(n, "a line this reader can't place");
    }
    touch(n);
  }
  return { root, lines };
}

/** A child by key: a key node, or a pair of a flow map value `{ a: b }`. Returns { value, line, node } or null. */
export function field(node, key) {
  if (!node) return null;
  const child = node.children.find((c) => c.key === key);
  if (child) return { value: unquote(child.value), line: child.line, node: child };
  if (node.value.startsWith("{")) {
    const pair = flow(node.value, node.line).find((p) => p.key === key);
    if (pair) return { value: pair.value, line: node.line, node: null };
  }
  return null;
}

/**
 * A flow list `[a, b]` as [{ value }], or a flow map `{ a: b }` as [{ key, value }]. Nesting, an unclosed value and an
 * anchor, alias or tag at the start of an element throw.
 */
export function flow(value, line) {
  const inner = value.slice(1, -1);
  const closes = { "[": "]", "{": "}" }[value[0]] === value.at(-1);
  if (!closes || /[[\]{}]/.test(inner)) throw new ParseError(line, "a nested or unclosed flow value");
  const element = (text) => {
    if (/^[&*!]/.test(text)) throw new ParseError(line, "an anchor, alias or tag");
    if (/^[?:](?:\s|$)/.test(text)) throw new ParseError(line, "an explicit key (? or :)");
    return unquote(text);
  };
  const parts = inner.split(",").map((s) => s.trim()).filter(Boolean);
  if (value.startsWith("[")) return parts.map((p) => ({ key: null, value: element(p) }));
  return parts.map((p) => {
    const at = p.search(/:(?:\s|$)/);
    if (at < 0) throw new ParseError(line, "a flow map entry with no colon");
    return { key: element(p.slice(0, at).trim()), value: element(p.slice(at + 1).trim()) };
  });
}

/** A list value as [{ value, line }]: a scalar, a flow list or `- ` items. */
export function listOf(found) {
  if (!found) return [];
  const { value, line, node } = found;
  if (value.startsWith("[")) return flow(value, line).map((p) => ({ value: p.value, line }));
  if (value) return [{ value, line }];
  return (node?.children ?? []).filter((c) => c.item).map((c) => ({ value: unquote(c.value), line: c.line }));
}

/** Every node under node, depth first. */
export function* walk(node) {
  for (const child of node.children) {
    yield child;
    yield* walk(child);
  }
}
