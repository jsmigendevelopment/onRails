// The links and note references in a span of Markdown (#1151, part of #1113), for notes-markdown.mjs: inline,
// reference-style, collapsed and shortcut links, autolinks, bare URLs, raw <a> elements (closed or not), and links and
// URLs inside image alt text, which a page prints as plain words. Every pattern runs in time linear in the span: the
// link patterns are prose-inline.mjs's, code spans are paired by run length in one pass, and a found link is blanked
// so no later pattern reads it again.
import { decode, LINK_DEST, LINK_TEXT, replacePairs, visibleText } from "./prose-inline.mjs";

// A note reference. A backslash before the bracket makes it text.
export const REF = /(?<!\\)\[\^([^\]\s]+)\]/g;
const LINK = new RegExp(`${LINK_TEXT}${LINK_DEST}`, "g");
const IMAGE = new RegExp(`!${LINK_TEXT}${LINK_DEST}?`, "g");
const SHORTCUT = new RegExp(LINK_TEXT, "g");
const AUTOLINK = /<((?:https?|ftp|mailto):[^\s<>]*)>/gi;
const BARE = /\b(?:https?:\/\/|ftp:\/\/|www\.)[^\s<>]*/gi;
// An attribute: its name, then a quoted, braced (MDX) or bare value, or no value at all (data-source).
const ATTRIBUTE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`)\s*\}|([^\s"'<>`]+)))?/g;

/** The span with every character but a newline made a space: same length, same lines. */
export const blank = (s) => s.replace(/[^\n]/g, " ");

/** A link label or note ID as Markdown matches it: any case, any run of spaces. */
export const label = (s) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** A tag's attributes as a map from lower-case name to value; the first of a name wins, as in a browser. */
export function attributes(tag) {
  const out = new Map();
  const body = tag.replace(/^<[^\s/>]*/, "").replace(/\/?>$/, "");
  for (const m of body.matchAll(ATTRIBUTE)) {
    const name = m[1].toLowerCase();
    if (!out.has(name)) out.set(name, m[2] ?? m[3] ?? m[4] ?? m[5] ?? m[6] ?? m[7] ?? "");
  }
  return out;
}

// A URL without the punctuation that ends the sentence around it.
function trimUrl(s) {
  let end = s.length;
  while (end > 0 && `.,;:!?'")]`.includes(s[end - 1])) end--;
  return s.slice(0, end);
}

// An inline destination, "(<url> 'title')" or "(url 'title')", as the URL it leads to.
function destination(dest) {
  const inner = dest.slice(1, -1).trim();
  const url = inner.startsWith("<") ? inner.slice(1, inner.indexOf(">") >>> 0) : inner.split(/\s/)[0];
  return decode(url).replace(/\\([!-/:-@[-`{-~])/g, "$1");
}

/** Each run of backticks paired with the next run of the same length in its paragraph, and the span between blanked. */
export function maskCode(text) {
  return text.split(/(\n[ \t]*\n)/).map((chunk) => {
    const runs = [...chunk.matchAll(/`+/g)];
    const next = [], seen = new Map();
    for (let i = runs.length - 1; i >= 0; i--) {
      next[i] = seen.get(runs[i][0].length) ?? -1;
      seen.set(runs[i][0].length, i);
    }
    let out = "", last = 0;
    for (let i = 0; i < runs.length; i++) {
      if (next[i] < 0) continue;
      const end = runs[next[i]].index + runs[next[i]][0].length;
      out += chunk.slice(last, runs[i].index) + blank(chunk.slice(runs[i].index, end));
      last = end;
      i = next[i];
    }
    return out + chunk.slice(last);
  }).join("");
}

/**
 * The links and note references in a span of Markdown, with `defs` the reference definitions by label:
 * { links: [{ href, title, index, source }], refs: [{ id, index }] }. `source` marks a raw <a data-source>.
 */
export function findLinks(text, defs) {
  const links = [];
  const add = (href, title, index, source = false) => {
    links.push({ href, title: visibleText(title).replace(REF, "").replace(/\s+/g, " ").trim(), index, source });
  };
  let t = maskCode(text);
  const refs = [...t.matchAll(REF)].map((m) => ({ id: m[1], index: m.index }));
  t = replacePairs(t, ["a"], (span, inner, index) => {
    const a = attributes(span.slice(0, span.indexOf(">") + 1));
    if (a.has("href")) add(a.get("href"), inner, index, a.has("data-source"));
    return blank(span);
  });
  // An <a> never closed still leads somewhere: its title is the text after it, to the next tag or blank line.
  t = t.replace(/<a(?=[\s/>])[^<>]*>/gi, (tag, index, whole) => {
    const a = attributes(tag);
    const after = whole.slice(index + tag.length, index + tag.length + 200).split(/<|\n[ \t]*\n/)[0];
    if (a.has("href")) add(a.get("href"), after, index, a.has("data-source"));
    return blank(tag);
  });
  // A URL in a raw image's alt or title prints as plain words.
  for (const m of t.matchAll(/<img(?=[\s/>])[^<>]*>/gi)) {
    const a = attributes(m[0]);
    for (const value of [a.get("alt"), a.get("title")]) for (const u of (value ?? "").matchAll(BARE)) add(trimUrl(u[0]), trimUrl(u[0]), m.index);
  }
  // An image's alt text can hold a link or a URL, which a page prints as plain words.
  const target = (text_, dest) => (dest.startsWith("(") ? destination(dest) : defs.get(label(dest.slice(1, -1) || text_)));
  t = t.replace(IMAGE, (s, alt, dest, index) => {
    const rest = alt.replace(LINK, (l, text_, to, at) => {
      const href = target(text_, to);
      if (href !== undefined) add(href, text_, index + 2 + at);
      return blank(l);
    });
    for (const m of rest.matchAll(BARE)) add(trimUrl(m[0]), trimUrl(m[0]), index + 2 + m.index);
    return blank(s);
  });
  t = t.replace(LINK, (s, text_, dest, index) => {
    if (text_.startsWith("^")) return s;
    const href = target(text_, dest);
    // A [text][ref] whose ref has no definition is two shortcuts, read next.
    if (href === undefined) return s;
    add(href, text_, index);
    return blank(s);
  });
  t = t.replace(SHORTCUT, (s, text_, index) => {
    const href = text_.startsWith("^") ? undefined : defs.get(label(text_));
    if (href === undefined) return s;
    add(href, text_, index);
    return blank(s);
  });
  t = t.replace(AUTOLINK, (s, url, index) => (add(url, url, index), blank(s)));
  for (const m of t.matchAll(BARE)) add(trimUrl(m[0]), trimUrl(m[0]), m.index);
  return { links, refs };
}
