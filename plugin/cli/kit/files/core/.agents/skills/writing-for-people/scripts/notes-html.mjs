// A rendered page read for its notes (#1152, from #1113), for check-notes.mjs only: the body's links with the block
// each sits in, the notes, the references and the note-like markup it can't pair. check-prose.mjs never reads this
// file, so its findings on a page stay main's. Comments, script, style, template and nav are blanked first, in
// document order, each character but a newline made a space. Then one pass over the tags with a stack, no parser
// library. Every step is linear: each element is pushed and popped once, a closing tag with nothing open to close
// costs one lookup, a candidate note's text and links move once, to its note or its own block, and nothing is spread
// into a call. notes-html-forms.mjs says which markup is a note.
import { attributes } from "./notes-links.mjs";
import { fragment, isBackLink, isContainer, markedRef, noteForm, noteId, noteMark } from "./notes-html-forms.mjs";
import { decode, HAS_WORD, INLINE, keep, TAG } from "./prose-inline.mjs";

const KINDS = {
  p: "paragraph", blockquote: "paragraph", li: "item", dt: "item", dd: "item", td: "cell", th: "cell",
  caption: "caption", figcaption: "caption", h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading",
};
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
// Code a reader doesn't read as the writer's prose: a [^id] in it is shown on purpose. Its links are still links.
// x-cdata holds a CDATA section's text (hideHidden), which holds no link and no reference.
const CODE = new Set(["code", "kbd", "pre", "samp", "var", "x-cdata"]);
// A block of this kind ends when the next one starts, unless a list, table or row opened after it.
const SIBLINGS = { li: ["li"], dt: ["dt", "dd"], dd: ["dt", "dd"], td: ["td", "th"], th: ["td", "th"] };
const LISTS = new Set(["ul", "ol", "dl", "table", "tr", "menu"]);
// A renderer prints a reference with no definition as it stands.
const LITERAL_REF = /\[\^([^\]\s]+)\]/g;
const BARE = /\b(?:https?:\/\/|ftp:\/\/|www\.)[^\s<>"]*/gi;
const SHOWN = ["alt", "title", "aria-label"];
const HIDE = /<!--|<!\[CDATA\[|<[!?]|<(script|style|template|nav)(?=[\s/>])/gi;

const blank = (s) => s.replace(/[^\n]/g, " ");
const newlines = (s) => keep(s, "").length;
// Each match of re in s with the line it starts on, counted forward from the last match, so a long span costs one pass.
function* withLines(s, re, line) {
  let at = 0;
  for (const m of s.matchAll(re)) {
    line += newlines(s.slice(at, m.index));
    at = m.index;
    yield [m, line];
  }
}
const trimUrl = (s) => s.replace(/[.,;:!?'")\]]+$/, "");
// A tag's attributes, values decoded.
const attrs = (tag) => new Map([...attributes(tag)].map(([k, v]) => [k, decode(v)]));
const ENCODE = { "<": "&lt;", ">": "&gt;", "&": "&amp;" };

// What a browser doesn't show, blanked in document order, so a <!-- inside a script hides nothing after it. A CDATA
// section is text in an x-cdata element, its < > & written as entities. Something left open hides nothing, and its
// kind isn't searched for again.
export function hideHidden(src) {
  const lower = src.toLowerCase(), dead = new Set();
  let out = "", last = 0;
  HIDE.lastIndex = 0;
  for (let m = HIDE.exec(src); m; m = HIDE.exec(src)) {
    // <!--> and <!---> are whole comments. CDATA is upper case only: any other <! runs to the next >, as in a browser.
    const close = m[1] ? `</${m[1].toLowerCase()}` : { "<!--": "-->", "<![CDATA[": "]]>" }[m[0]] ?? ">";
    const at = dead.has(close) ? -1 : lower.indexOf(close, m.index + (m[0] === "<!--" ? 2 : m[0].length));
    if (at < 0) {
      dead.add(close);
      continue;
    }
    const end = close.startsWith("</") ? (lower.indexOf(">", at) + 1 || src.length) : at + close.length;
    const inner = m[0] === "<![CDATA[" ? `<x-cdata>${src.slice(m.index + 9, at).replace(/[<>&]/g, (c) => ENCODE[c])}</x-cdata>` : blank(src.slice(m.index, end));
    out += src.slice(last, m.index) + inner;
    last = HIDE.lastIndex = end;
  }
  return out + src.slice(last);
}

class Reader {
  doc = { blocks: [], links: [], notes: [], refs: [], unrecognised: [] };
  stack = [];
  open = new Map();
  blocks = [];
  cands = [];
  closed = [];
  lists = [];
  footnotes = [];
  pending = [];
  ids = new Set();
  inContainer = new Set();
  link = null;
  line = 1;
  code = 0;
  items = 0;
  noteref = 0;
  loose = null;

  // Where text goes now: the open candidate note, else the open block, else a loose block for text outside any block.
  owner() {
    return this.cands.at(-1)?.cand ?? this.blocks.at(-1)?.block ?? (this.loose ??= { line: this.line, kind: "paragraph", text: "", links: [] });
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

  // A link goes to the open candidate note, else to `shown` (an attribute's own block), else to the open block.
  addLink(link, shown = null) {
    const into = this.cands.length || !shown ? this.owner() : shown;
    into.links.push(link);
    if (!this.cands.length) this.doc.links.push(Object.assign(link, { block: into }));
  }

  // Bare URLs in text or a shown attribute: a page prints them as words.
  urls(s, line, shown = null) {
    for (const [m, at] of withLines(s, BARE, line)) this.addLink({ href: trimUrl(m[0]), title: trimUrl(m[0]), line: at, source: false }, shown);
  }

  text(s) {
    const shown = decode(s);
    if (this.link) this.link.title += shown;
    if (HAS_WORD.test(s) || this.cands.length || this.blocks.length || this.loose) this.owner().text += this.code ? keep(s) : shown;
    if (!this.code) {
      for (const [m, line] of withLines(shown, LITERAL_REF, this.line)) this.doc.refs.push({ id: m[1], key: m[0], line });
      if (!this.link) this.urls(shown, this.line);
    }
    this.line += newlines(s);
  }

  tag(tag) {
    const name = /^<\/?([\w.:-]+)/.exec(tag)[1].toLowerCase();
    if (this.cands.length || this.blocks.length || this.loose) this.owner().text += keep(tag, INLINE.has(name) ? "" : " ");
    if (tag[1] !== "/") this.openTag(tag, name, attrs(tag));
    else {
      if (!INLINE.has(name)) this.endLoose();
      if (this.open.get(name)) this.popThrough(this.stack.findLastIndex((e) => e.name === name));
    }
    this.line += newlines(tag);
  }

  // Closes every element from the top of the stack down to index, that one included.
  popThrough(index) {
    while (this.stack.length > index) {
      const e = this.stack.pop();
      this.open.set(e.name, this.open.get(e.name) - 1);
      if (e.block) this.finish(this.blocks.pop().block);
      if (e.cand) this.closeCand(e);
      if (e.link) this.link = null;
      if (e.noteref) this.noteref--;
      if (e.footnotes && !this.footnotes.pop().notes) this.odd(e.line, "a footnotes container with no note in it");
      if (LISTS.has(e.name)) this.lists.pop();
      if (CODE.has(e.name)) this.code--;
    }
  }

  // A candidate tells the one around it whether it holds a note with an id, so a wrapper is known at its close.
  closeCand(e) {
    const c = this.cands.pop().cand;
    if (e.item) this.items--;
    if (c.parent && c.contained && (c.raw || c.idInside)) c.parent.idInside = true;
    this.closed.push(c);
  }

  // A block-level tag ends a loose block and an open <p>, and a list item or cell ends the one before it.
  closeImplied(name) {
    const top = this.blocks.at(-1);
    if (!INLINE.has(name)) {
      this.endLoose();
      if (top?.name === "p") this.popThrough(top.index);
      else if (top && SIBLINGS[top.name]?.includes(name) && top.index > (this.lists.at(-1) ?? -1)) this.popThrough(top.index);
      const cand = this.cands.at(-1);
      if (cand?.name === "li" && name === "li" && cand.index > (this.lists.at(-1) ?? -1)) this.popThrough(cand.index);
    }
    if (name === "a" && this.link) this.popThrough(this.stack.findLastIndex((e) => e.link));
  }

  openTag(tag, name, a) {
    this.closeImplied(name);
    for (const k of SHOWN) if (a.has(k)) this.urls(a.get(k), this.line, { line: this.line, kind: "alt", text: a.get(k), links: [] });
    if (a.get("id")) this.ids.add(a.get("id"));
    if (a.get("id") && this.footnotes.length) this.inContainer.add(a.get("id"));
    if (VOID.has(name) || /\/>$/.test(tag)) return;
    const e = { name, index: this.stack.length, line: this.line };
    this.stack.push(e);
    this.open.set(name, (this.open.get(name) ?? 0) + 1);
    if (LISTS.has(name)) this.lists.push(e.index);
    if (CODE.has(name)) this.code++;
    this.openCand(e, name, a);
    if (isContainer(a)) {
      e.footnotes = true;
      this.footnotes.push({ notes: 0 });
    }
    if (name === "a") this.openLink(e, a);
    else if (markedRef(a) || name === "sup") e.noteref = Boolean(++this.noteref);
  }

  openCand(e, name, a) {
    const contained = this.footnotes.length > 0;
    const mark = noteMark(a, name, { contained, inItem: this.items > 0 });
    if (mark) {
      e.cand = { ...mark, contained, confirmed: false, idInside: false, parent: this.cands.at(-1)?.cand ?? null, kind: KINDS[name] ?? "paragraph", line: this.line, text: "", links: [] };
      if (contained) this.footnotes.at(-1).notes++;
      if (contained && name === "li") e.item = Boolean(++this.items);
      this.cands.push(e);
    } else if (KINDS[name] && !this.cands.length) {
      e.block = { line: this.line, kind: KINDS[name], text: "", links: [] };
      this.blocks.push(e);
    }
  }

  openLink(e, a) {
    const to = fragment(a);
    if (isBackLink(a)) {
      if (this.cands.length) this.cands.at(-1).cand.confirmed = true;
      else this.odd(this.line, `a back link to #${to} outside any note`);
    } else if (to !== null && markedRef(a)) return void this.doc.refs.push({ id: noteId(to), key: to, line: this.line });
    else if (to !== null) this.pending.push({ to, line: this.line, marked: this.noteref > 0 });
    else if (markedRef(a)) this.odd(this.line, "a note reference that leads out of the page");
    e.link = this.link = { href: decode(a.get("href") ?? ""), title: "", line: this.line, source: a.has("data-source") };
    this.addLink(e.link);
  }
}

// A candidate is a note when it has an id and, in a container, holds no other note with an id, or, outside one, holds
// a back link. Settled outermost first, so each one's text and links move once: to its note, or to a block of its own.
function settle(reader) {
  const { doc, closed } = reader;
  for (let i = closed.length - 1; i >= 0; i--) {
    const c = closed[i];
    const note = c.raw && (c.contained ? !c.idInside : c.confirmed);
    c.final = note ? c : (c.parent?.final ?? null);
  }
  for (const c of closed) {
    if (c.final === c) {
      doc.notes.push({ id: noteId(c.raw), key: c.raw, line: c.line, text: c.text, links: c.links });
      continue;
    }
    if (!c.final && c.contained && !c.raw && !c.idInside) reader.odd(c.line, "a note with no id in a footnotes container");
    if (!c.final && !c.contained && c.marked) reader.odd(c.line, "a note with no footnotes container and no back link");
    if (c.final) {
      c.final.text += ` ${c.text}`;
      for (const l of c.links) c.final.links.push(l);
      continue;
    }
    const block = { line: c.line, kind: c.kind, text: c.text, links: c.links };
    reader.finish(block);
    for (const l of c.links) doc.links.push(Object.assign(l, { block }));
  }
}

// An in-page link is a reference when it leads to a note. One with a note's form, or inside a <sup> or a marked
// reference, that leads nowhere is broken; one that leads to markup in a footnotes container that isn't a note is
// note-like markup this reader can't pair.
function pair(reader) {
  const { doc } = reader;
  const notes = new Set(doc.notes.map((n) => n.key));
  for (const p of reader.pending) {
    if (notes.has(p.to)) doc.refs.push({ id: noteId(p.to), key: p.to, line: p.line });
    else if (reader.inContainer.has(p.to) || (p.marked && !reader.ids.has(p.to) && !noteForm(p.to))) reader.odd(p.line, `a note reference to #${p.to} that matches no note`);
    else if (noteForm(p.to) && !reader.ids.has(p.to)) doc.refs.push({ id: noteId(p.to), key: p.to, line: p.line });
    else if (p.marked && noteForm(p.to)) reader.odd(p.line, `a note reference to #${p.to} that matches no note`);
  }
}

/**
 * A rendered page read for its notes: { blocks, links, notes, refs, unrecognised }. links: the body's links as
 * { href, title, line, source, block }, source true when marked data-source. notes: [{ id, key, line, text, links }],
 * key the element id as written. refs: [{ id, key, line }], each link to a note and each [^id] left in visible text.
 * unrecognised: note-like markup in no known form, as { line, what }.
 */
export function readHtml(src) {
  const text = hideHidden(src);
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
  settle(reader);
  pair(reader);
  for (const list of Object.values(reader.doc)) list.sort((x, y) => x.line - y.line);
  return reader.doc;
}
