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
const AUTOLINK = /<((?:https?|ftp|mailto):[^\s<>]*)>/gi;
// An MDX component's opening tag (<Link ...>): a capital first, as JSX tells a component from an HTML element.
const COMPONENT = /<[A-Z][\w.]*(?=[\s/>])[^<>]*>/g;
const BARE = /\b(?:https?:\/\/|ftp:\/\/|www\.)[^\s<>]*/gi;
// A title with none of the marks visibleText reads (tags, code, images, links, emphasis, escapes, entities, URLs)
// is already what a reader sees, so it skips that work: a span full of short links costs one test a link.
const MARKED = /[<`![*~_\\&]|https?:\/\/|ftp:\/\/|mailto:|www\./i;
// An attribute: its name, then a quoted, braced (MDX) or bare value, or no value at all (data-source).
const ATTRIBUTE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`)\s*\}|([^\s"'<>`]+)))?/g;

/** The span with every character but a newline made a space: same length, same lines. */
export const blank = (s) => (s.includes("\n") ? s.replace(/[^\n]/g, " ") : " ".repeat(s.length));

/** A link label or note ID as Markdown matches it: any case, any run of spaces. */
export const label = (s) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** Whether a tag's first href is a plain string: double- or single-quoted, or a template literal without ${. */
function literalHref(tag) {
  const body = tag.replace(/^<[^\s/>]*/, "");
  for (const m of body.matchAll(ATTRIBUTE)) {
    if (m[1].toLowerCase() !== "href") continue;
    return [m[2], m[3], m[4], m[5]].some((v) => v !== undefined) || (m[6] !== undefined && !m[6].includes("${"));
  }
  return false;
}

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
  return text.includes("`") ? text.split(/(\n[ \t]*\n)/).map(maskChunk).join("") : text;
}

// One paragraph of maskCode. Runs are kept as two lists of numbers and the output as a list of pieces joined once,
// so a paragraph of many runs makes little garbage.
function maskChunk(chunk) {
  if (!chunk.includes("`")) return chunk;
  const at = [], size = [], run = /`+/g;
  for (let m = run.exec(chunk); m; m = run.exec(chunk)) {
    at.push(m.index);
    size.push(m[0].length);
  }
  const next = new Int32Array(at.length), seen = new Map();
  for (let i = at.length - 1; i >= 0; i--) {
    next[i] = seen.get(size[i]) ?? -1;
    seen.set(size[i], i);
  }
  const out = [];
  let last = 0;
  for (let i = 0; i < at.length; i++) {
    if (next[i] < 0) continue;
    const end = at[next[i]] + size[next[i]];
    out.push(chunk.slice(last, at[i]), blank(chunk.slice(at[i], end)));
    last = end;
    i = next[i];
  }
  out.push(chunk.slice(last));
  return out.join("");
}

// Walk one match at a time so a dense paragraph doesn't keep every regex match alive until replacement ends.
function takeShortcuts(text, defs, collect, mask) {
  if (!defs.size) return text;
  const parts = [];
  const pattern = new RegExp(LINK_TEXT, "g");
  let from = 0;
  let previous, href, title;
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    const [, rawTitle] = m;
    // Repeated references share a label and title. Normalize them once per run of identical labels.
    if (rawTitle !== previous) {
      previous = rawTitle;
      href = rawTitle.startsWith("^") ? undefined : defs.get(label(rawTitle));
      if (href !== undefined) title = cleanTitle(rawTitle);
    }
    if (href === undefined) continue;
    collect(href, title, m.index, false);
    if (mask) {
      parts.push(text.slice(from, m.index), blank(m[0]));
      from = pattern.lastIndex;
    }
  }
  return from ? parts.join("") + text.slice(from) : text;
}

function cleanTitle(title) {
  const seen = MARKED.test(title) ? visibleText(title).replace(REF, "") : title;
  return seen.replace(/\s+/g, " ").trim();
}

/**
 * The links and note references in a span of Markdown, with `defs` the reference definitions by label:
 * { links: [{ href, title, index, source }], refs: [{ id, index }] }. `source` marks a raw <a data-source>.
 * A caller that consumes links as they arrive can supply `onLink(href, title, index, source)`. With `mdx`, a tag's
 * href={"..."} or href={`...`} is read too, on <a> and on a component such as <Link>.
 */
export function findLinks(text, defs, onLink, { mdx = false } = {}) {
  const links = [];
  const collect = onLink ?? ((href, title, index, source) => links.push({ href, title, index, source }));
  const add = (href, title, index, source = false) => collect(href, cleanTitle(title), index, source);
  let t = maskCode(text);
  const refs = [];
  // In MDX a tag's attributes are read from the text itself: a template string's backticks pair as a code span.
  const attrs = (tag, index) => attributes(mdx ? text.slice(index, index + tag.length) : tag);
  for (const m of t.matchAll(REF)) refs.push({ id: m[1], index: m.index });
  t = replacePairs(t, ["a"], (span, inner, index) => {
    const a = attrs(span.slice(0, span.indexOf(">") + 1), index);
    if (a.has("href")) add(a.get("href"), inner, index, a.has("data-source"));
    return blank(span);
  });
  // An <a> never closed still leads somewhere: its title is the text after it, to the next tag or blank line.
  const after = (tag, index, whole) => whole.slice(index + tag.length, index + tag.length + 200).split(/<|\n[ \t]*\n/)[0];
  t = t.replace(/<a(?=[\s/>])[^<>]*>/gi, (tag, index, whole) => {
    const a = attrs(tag, index);
    if (a.has("href")) add(a.get("href"), after(tag, index, whole), index, a.has("data-source"));
    return blank(tag);
  });
  // An MDX component with an href leads there too, its title the text after it.
  if (mdx) {
    t = t.replace(COMPONENT, (tag, index, whole) => {
      // Fail closed: an href that is an expression ({ok ? "u" : "/x"}, {x}) leaves the tag to the bare-URL scan.
      if (!literalHref(text.slice(index, index + tag.length))) return tag;
      const a = attrs(tag, index);
      add(a.get("href"), after(tag, index, whole), index, a.has("data-source"));
      return blank(tag);
    });
  }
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
  // Every raw URL has a scheme colon or the dot in "www.". Only those need shortcut spans masked.
  const hasUrl = t.includes(":") || t.includes(".");
  t = takeShortcuts(t, defs, collect, hasUrl);
  if (!hasUrl) return { links, refs };
  t = t.replace(AUTOLINK, (s, url, index) => (add(url, url, index), blank(s)));
  for (const m of t.matchAll(BARE)) add(trimUrl(m[0]), trimUrl(m[0]), m.index);
  return { links, refs };
}
