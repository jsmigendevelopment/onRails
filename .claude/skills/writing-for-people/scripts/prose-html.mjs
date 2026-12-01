// The HTML input of prose-extract.mjs (#1113): what a reader sees in a rendered page, with its links and notes, for
// check-prose.mjs and check-notes.mjs. One pass over the tags with a stack, no parser library. Script, style and
// template elements (and nav, for the notes check), comments and declarations are blanked first, each character but a
// newline made a space, so an index in the cleaned text is the same place in the file. Every scan is linear: tags and
// attributes use patterns reviewed for it, each element is pushed and popped once, and a closing tag with nothing open
// to close costs one lookup. html-notes.mjs says which markup is a note.
import { isBackLink, isContainer, noteMark, oddRef, refTarget } from "./html-notes.mjs";
import { ATTRIBUTES, decode, HAS_WORD, INLINE, keep, replaceBetween, replacePairs, TAG } from "./prose-inline.mjs";

const KINDS = {
  p: "paragraph", blockquote: "paragraph", li: "item", dt: "item", dd: "item", td: "cell", th: "cell",
  caption: "caption", figcaption: "caption", h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading",
};
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
// Text a reader doesn't read as the writer's prose. Its links are still links.
const CODE = new Set(["code", "kbd", "pre", "q", "samp", "var"]);
// A block of this kind ends when the next one starts, unless a list, table or row opened after it.
const SIBLINGS = { li: ["li"], dt: ["dt", "dd"], dd: ["dt", "dd"], td: ["td", "th"], th: ["td", "th"] };
const CONTAINERS = new Set(["ul", "ol", "dl", "table", "tr", "menu"]);
const LITERAL_REF = /\[\^([^\]\s]+)\]/g;

/** Each character but a newline made a space: the same length and the same lines. */
export const blank = (s) => s.replace(/[^\n]/g, " ");
const lines = (s) => s.split("\n").length - 1;

// An HTML attribute: quoted, or unquoted up to a space, a quote or the tag's end.
const ATTRIBUTE = /([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+))/g;

/** A tag's attributes, names in lower case and values decoded. A bare attribute (data-source) has the value "". */
export function attributes(tag) {
  const out = new Map();
  const rest = tag.replace(ATTRIBUTE, (all, name, ...v) => {
    if (!out.has(name.toLowerCase())) out.set(name.toLowerCase(), decode(v.slice(0, 3).find((x) => x !== undefined) ?? ""));
    return " ";
  });
  for (const m of rest.matchAll(/\s([A-Za-z_:][\w:.-]*)(?=[\s/>])/g)) if (!out.has(m[1].toLowerCase())) out.set(m[1].toLowerCase(), "");
  return out;
}

// One pass over a page's tags. The stack holds every open element; blocks, notes, links and containers hold the open
// ones of each sort, so the innermost is always at the end. A note-like element collects its text and links as a
// note, and is settled when it closes: a note when it sat in a footnotes container or held a back link, else prose.
class Reader {
  doc = { blocks: [], links: [], notes: [], refs: [], unrecognised: [] };
  stack = [];
  open = new Map();
  blocks = [];
  notes = [];
  links = [];
  containers = [];
  line = 1;
  code = 0;
  footnotes = 0;
  loose = null;

  // Where text goes now: the open note, else the open block, else a loose block for text outside any block.
  owner() {
    return this.notes.at(-1)?.note ?? this.blocks.at(-1)?.block ?? (this.loose ??= { line: this.line, kind: "paragraph", text: "", links: [] });
  }

  finish(block) {
    if (block && (HAS_WORD.test(block.text) || block.links.length)) this.doc.blocks.push(block);
  }

  endLoose() {
    this.finish(this.loose);
    this.loose = null;
  }

  odd(what) {
    this.doc.unrecognised.push({ line: this.line, what });
  }

  // Closes every element from the top of the stack down to index, that one included.
  popThrough(index) {
    while (this.stack.length > index) {
      const e = this.stack.pop();
      this.open.set(e.name, this.open.get(e.name) - 1);
      if (e.block) this.finish(this.blocks.pop().block);
      if (e.note) this.settle(this.notes.pop());
      if (e.link) this.links.pop();
      if (e.footnotes) this.footnotes--;
      if (CONTAINERS.has(e.name)) this.containers.pop();
      if (CODE.has(e.name)) this.code--;
    }
  }

  // A closed note-like element: a note, or prose that goes back to whatever holds it, its links body links again.
  settle({ name, note }) {
    if (note.confirmed && note.id) return void this.doc.notes.push(note);
    if (note.marked) this.doc.unrecognised.push({ line: note.line, what: `a note with no footnotes container and no back link` });
    const into = this.notes.at(-1)?.note ?? this.blocks.at(-1)?.block ?? { line: note.line, kind: KINDS[name] ?? "paragraph", text: "", links: [] };
    into.text += note.text;
    into.links.push(...note.links);
    if (!this.notes.length) for (const l of note.links) this.doc.links.push(Object.assign(l, { block: into }));
    if (!this.notes.length && !this.blocks.length) this.finish(into);
  }

  text(s) {
    for (const l of this.links) l.link.title += decode(s);
    if (HAS_WORD.test(s) || this.notes.length || this.blocks.length || this.loose) {
      this.owner().text += this.code && !this.notes.length ? keep(s) : decode(s);
    }
    // A renderer prints a reference with no definition as it stands: [^id].
    if (!this.code) for (const m of s.matchAll(LITERAL_REF)) this.doc.refs.push({ id: m[1], line: this.line + lines(s.slice(0, m.index)) });
    this.line += lines(s);
  }

  tag(tag) {
    const name = /^<\/?([\w.:-]+)/.exec(tag)[1].toLowerCase();
    if (this.notes.length || this.blocks.length || this.loose) this.owner().text += keep(tag, INLINE.has(name) ? "" : " ");
    if (tag[1] !== "/") this.openTag(tag, name, attributes(tag));
    else {
      if (!INLINE.has(name)) this.endLoose();
      if (this.open.get(name)) this.popThrough(this.stack.findLastIndex((e) => e.name === name));
    }
    this.line += lines(tag);
  }

  // A block-level tag ends a loose block and an open <p>, and a list item or cell ends the one before it.
  closeImplied(name) {
    const top = this.blocks.at(-1);
    if (!INLINE.has(name)) {
      this.endLoose();
      if (top?.name === "p") this.popThrough(top.index);
      else if (top && SIBLINGS[top.name]?.includes(name) && top.index > (this.containers.at(-1) ?? -1)) this.popThrough(top.index);
    }
    if (name === "a" && this.links.length) this.popThrough(this.links.at(-1).index);
  }

  openTag(tag, name, a) {
    this.closeImplied(name);
    const note = this.notes.at(-1)?.note ?? null;
    for (const [attr, value] of a) {
      if (ATTRIBUTES[attr] && HAS_WORD.test(value)) this.doc.blocks.push({ line: this.line, kind: ATTRIBUTES[attr], text: value, links: [], attribute: true, note });
    }
    if (VOID.has(name) || /\/>$/.test(tag)) return;
    const e = { name, index: this.stack.length };
    this.stack.push(e);
    this.open.set(name, (this.open.get(name) ?? 0) + 1);
    if (CONTAINERS.has(name)) this.containers.push(e.index);
    if (CODE.has(name)) this.code++;
    const mark = noteMark(a);
    if (mark) {
      e.note = { id: mark.id, marked: mark.marked, confirmed: this.footnotes > 0, line: this.line, text: "", links: [] };
      this.notes.push(e);
    } else if (KINDS[name] && !this.notes.length) {
      e.block = { line: this.line, kind: KINDS[name], text: "", links: [] };
      this.blocks.push(e);
    }
    if (isContainer(a)) {
      e.footnotes = true;
      this.footnotes++;
    }
    if (name === "a") this.openLink(e, a);
  }

  openLink(e, a) {
    const ref = refTarget(a);
    if (ref !== null) return void this.doc.refs.push({ id: ref, line: this.line });
    if (isBackLink(a)) {
      if (this.notes.length) this.notes.at(-1).note.confirmed = true;
      else this.odd(`a back link to ${a.get("href")} outside any note`);
    }
    const odd = oddRef(a, this.open.get("sup") > 0);
    if (odd && !isBackLink(a)) this.odd(odd);
    e.link = { href: a.get("href") ?? "", title: "", line: this.line, source: a.has("data-source") };
    this.links.push(e);
    const into = this.owner();
    into.links.push(e.link);
    if (!this.notes.length) this.doc.links.push(Object.assign(e.link, { block: into }));
  }
}

/**
 * A rendered page read for its prose: { blocks, links, notes, refs, unrecognised }. blocks: [{ line, kind, text, links }]
 * outside the notes, plus visible attributes (attribute: true, note: the note-like element they sit in, if any; they
 * belong to the notes only when that one turned out a note, note.confirmed). links: the body's
 * links as { href, title, line, source, block }, source true when marked data-source. notes: [{ id, line, text, links }].
 * refs: [{ id, line }], each link to a note and each [^id] left in the text. unrecognised: note-like markup in no known
 * form, as { line, what }. With `notes`, for check-notes.mjs, <nav> is left out too.
 */
export function readHtml(src, { notes = false } = {}) {
  const skip = ["script", "style", "template", ...(notes ? ["nav"] : [])];
  const text = replacePairs(replaceBetween(src, "<!--", "-->", blank).replace(/<[!?][^<>]*>/g, blank), skip, blank);
  const reader = new Reader();
  let last = 0;
  for (const m of text.matchAll(TAG)) {
    reader.text(text.slice(last, m.index));
    reader.tag(m[0]);
    last = m.index + m[0].length;
  }
  reader.text(text.slice(last));
  reader.popThrough(0);
  reader.endLoose();
  for (const list of [reader.doc.blocks, reader.doc.notes]) list.sort((x, y) => x.line - y.line);
  return reader.doc;
}

/** The visible blocks of an HTML page for check-prose.mjs: [{ file, line, text, kind }], each note as a paragraph. */
export function extractHtml(file, src) {
  const doc = readHtml(src);
  const all = [...doc.blocks, ...doc.notes.map((n) => ({ ...n, kind: "paragraph" }))];
  return all
    .map((b) => ({ file, line: b.line, text: b.text.split("\n").map((s) => s.trim()).join("\n"), kind: b.kind }))
    .filter((b) => HAS_WORD.test(b.text))
    .sort((x, y) => x.line - y.line);
}
