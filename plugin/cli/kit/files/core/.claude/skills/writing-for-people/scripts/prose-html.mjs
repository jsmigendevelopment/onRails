// The HTML input of prose-extract.mjs (#1113): what a reader sees in a rendered page, with its links and notes, for
// check-prose.mjs and check-notes.mjs. One pass over the tags with a stack, no parser library. Script, style and
// template elements (and nav, for the notes check), comments and declarations are blanked first, each character but a
// newline made a space, so an index in the cleaned text is the same place in the file. Every scan is linear: tags and
// attributes use patterns reviewed for it, each element is pushed and popped once, and a closing tag with nothing open
// to close costs one lookup. html-notes.mjs says which markup is a note.
import { isBackLink, isContainer, markedRef, noteMark, refTarget, role } from "./html-notes.mjs";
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
// ones of each sort, so the innermost is always at the end. A note-like element (a candidate) keeps its own text and
// links. When it closes it only records the candidate around it; pair() decides afterwards, once per candidate, what
// it is, so nothing is copied up the stack.
class Reader {
  doc = { blocks: [], links: [], notes: [], refs: [], unrecognised: [] };
  stack = [];
  open = new Map();
  blocks = [];
  notes = [];
  links = [];
  containers = [];
  footnotes = [];
  candidates = [];
  pending = [];
  line = 1;
  code = 0;
  noteref = 0;
  loose = null;

  // Where text goes now: the open candidate, else the open block, else a loose block for text outside any block.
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

  odd(line, what) {
    this.doc.unrecognised.push({ line, what });
  }

  // Closes every element from the top of the stack down to index, that one included.
  popThrough(index) {
    while (this.stack.length > index) {
      const e = this.stack.pop();
      this.open.set(e.name, this.open.get(e.name) - 1);
      if (e.block) this.finish(this.blocks.pop().block);
      if (e.note) {
        this.notes.pop();
        e.note.parent = this.notes.at(-1)?.note ?? null;
        this.candidates.push(e.note);
      }
      if (e.link) this.links.pop();
      if (e.noteref) this.noteref--;
      if (e.footnotes) this.closeContainer(this.footnotes.pop());
      if (CONTAINERS.has(e.name)) this.containers.pop();
      if (CODE.has(e.name)) this.code--;
    }
  }

  closeContainer(container) {
    if (!container.notes) this.odd(container.line, "a footnotes container with no note in it");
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
    this.openNote(e, name, a);
    if (role(a) === "doc-noteref") {
      e.noteref = true;
      this.noteref++;
    }
    if (isContainer(a)) {
      e.footnotes = true;
      this.footnotes.push({ line: this.line, notes: 0 });
    }
    if (name === "a") this.openLink(e, a);
  }

  openNote(e, name, a) {
    const container = this.notes.length ? null : this.footnotes.at(-1);
    const mark = noteMark(a, name, Boolean(container));
    if (mark) {
      e.note = { id: mark.id, raw: mark.raw, marked: mark.marked, confirmed: Boolean(container), kind: KINDS[name] ?? "paragraph", line: this.line, text: "", links: [] };
      if (container) container.notes++;
      this.notes.push(e);
    } else if (KINDS[name] && !this.notes.length) {
      e.block = { line: this.line, kind: KINDS[name], text: "", links: [] };
      this.blocks.push(e);
    }
  }

  openLink(e, a) {
    const href = a.get("href") ?? "";
    const ref = refTarget(a);
    if (ref !== null) return void this.doc.refs.push({ id: ref, line: this.line });
    if (isBackLink(a)) {
      if (this.notes.length) this.notes.at(-1).note.confirmed = true;
      else this.odd(this.line, `a back link to ${href} outside any note`);
    } else if (href.startsWith("#")) {
      // Paired once the page is read: a link to a note is a reference. A marked one that finds none is note-like.
      this.pending.push({ target: href.slice(1), line: this.line, marked: this.noteref > 0 || this.open.get("sup") > 0 });
    } else if (markedRef(a)) this.odd(this.line, "a note reference that leads out of the page");
    e.link = { href, title: "", line: this.line, source: a.has("data-source") };
    this.links.push(e);
    const into = this.owner();
    into.links.push(e.link);
    if (!this.notes.length) this.doc.links.push(Object.assign(e.link, { block: into }));
  }
}

// Settles every candidate once, outermost first: a note when it was in a container or held a back link, else what the
// candidate around it became, or prose of its own. Its text and links move once, to that note or its own block.
function pair(reader) {
  const { doc, candidates } = reader;
  for (let i = candidates.length - 1; i >= 0; i--) {
    const n = candidates[i];
    n.final = n.confirmed && n.id ? n : (n.parent?.final ?? null);
  }
  for (const n of candidates) {
    if (n.final === n) doc.notes.push(n);
    else if (n.marked && !n.final) reader.odd(n.line, "a note with no footnotes container and no back link");
    if (n.final === n) continue;
    if (n.final) {
      n.final.text += ` ${n.text}`;
      n.final.links.push(...n.links);
      continue;
    }
    const block = { line: n.line, kind: n.kind, text: n.text, links: n.links };
    reader.finish(block);
    for (const l of n.links) doc.links.push(Object.assign(l, { block }));
  }
  for (const b of doc.blocks) if (b.note) b.note = b.note.final;
  const raw = new Map(doc.notes.map((n) => [n.raw, n.id]));
  for (const p of reader.pending) {
    if (raw.has(p.target)) doc.refs.push({ id: raw.get(p.target), line: p.line });
    else if (p.marked) reader.odd(p.line, `a note reference to #${p.target} that matches no note`);
  }
}

/**
 * A rendered page read for its prose: { blocks, links, notes, refs, unrecognised }. blocks: [{ line, kind, text, links }]
 * outside the notes, plus visible attributes (attribute: true; note: the note they sit in, or null). links: the body's
 * links as { href, title, line, source, block }, source true when marked data-source. notes: [{ id, line, text, links }].
 * refs: [{ id, line }], each link to a note and each [^id] left in the text. unrecognised: note-like markup in no known
 * form, as { line, what }. With `notes`, for check-notes.mjs, <nav> is left out too. CDATA is text, as in SVG.
 */
export function readHtml(src, { notes = false } = {}) {
  const skip = ["script", "style", "template", ...(notes ? ["nav"] : [])];
  const text = replacePairs(cdataAsText(replaceBetween(src, "<!--", "-->", blank)).replace(/<[!?][^<>]*>/g, blank), skip, blank);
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
  pair(reader);
  for (const list of Object.values(reader.doc)) list.sort((x, y) => x.line - y.line);
  return reader.doc;
}

// Each closed CDATA section as its text: the markers blanked, < > and & inside written as entities, so the tag pass
// reads them as text and decodes them back.
function cdataAsText(text) {
  let out = "", last = 0;
  for (let at = text.indexOf("<![CDATA["); at >= 0; at = text.indexOf("<![CDATA[", last)) {
    const end = text.indexOf("]]>", at + 9);
    if (end < 0) break;
    const inner = text.slice(at + 9, end).replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c]);
    out += text.slice(last, at) + " ".repeat(9) + inner + "   ";
    last = end + 3;
  }
  return out + text.slice(last);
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
