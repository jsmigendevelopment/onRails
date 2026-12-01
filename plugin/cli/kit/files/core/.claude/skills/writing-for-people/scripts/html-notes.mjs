// How a rendered page marks its footnotes (#1113), for prose-html.mjs. The known forms:
//   GitHub:      <a href="#user-content-fn-a" data-footnote-ref>, <li id="user-content-fn-a">, data-footnote-backref
//   the kit:     <a href="#fn-a">, an element with id="fn-a"
//   pandoc:      <a href="#fn1" role="doc-noteref">, <li id="fn1">, <a href="#fnref1" role="doc-backlink">
//   Hugo, Goldmark: <a href="#fn:1" class="footnote-ref">, <li id="fn:1">, <a href="#fnref:1" class="footnote-backref">
//   markdown-it: <sup class="footnote-ref"><a href="#fn1">, <li id="fn1" class="footnote-item">, footnote-backref
// An element is a note only inside a footnotes container or with a back link, so a plain <p id="fn-intro"> stays prose.

const NOTE_ID = /^(?:user-content-)?fn(?:[-:].|\d)/i;
const BACK_ID = /^(?:user-content-)?fnref(?:[-:].|\d)/i;
const classes = (a) => new Set((a.get("class") ?? "").toLowerCase().split(/\s+/).filter(Boolean));
const role = (a) => (a.get("role") ?? "").trim().toLowerCase();

/** A note's ID from an element id or a link's #fragment: fn-a, user-content-fn-a, fn:1 and fn1 give a, 1 and 1. */
export const noteId = (id) => id.replace(/^(?:user-content-)?fn[-:]?/i, "");

// A link marked as a note reference by its role, a data attribute or its class.
const markedRef = (a) => role(a) === "doc-noteref" || a.has("data-footnote-ref") || classes(a).has("footnote-ref");

/** The note ID a link refers to, or null when it isn't a note reference. */
export function refTarget(a) {
  const href = a.get("href") ?? "";
  if (!href.startsWith("#") || isBackLink(a)) return null;
  return markedRef(a) || NOTE_ID.test(href.slice(1)) ? noteId(href.slice(1)) : null;
}

/** True when a link leads from a note back to its reference. */
export function isBackLink(a) {
  const href = a.get("href") ?? "", c = classes(a);
  const marked = role(a) === "doc-backlink" || a.has("data-footnote-backref") || c.has("footnote-back") || c.has("footnote-backref");
  return href.startsWith("#") && (marked || BACK_ID.test(href.slice(1)));
}

/** True when an element holds a page's notes: role="doc-endnotes", data-footnotes or class "footnotes". */
export const isContainer = (a) => role(a) === "doc-endnotes" || a.has("data-footnotes") || classes(a).has("footnotes");

/**
 * What an element says about being a note: { id, marked } when its id has a note's form or its role or class marks it
 * (marked: true), id null when it is marked but has no id. null for any other element.
 */
export function noteMark(a) {
  const id = a.get("id") ?? "", r = role(a);
  const marked = r === "doc-endnote" || r === "doc-footnote" || classes(a).has("footnote-item");
  if (id && (marked || NOTE_ID.test(id))) return { id: noteId(id), marked };
  return marked ? { id: null, marked } : null;
}

/**
 * Why a link that is no known reference still looks like one, or null: a marked link that leads out of the page, or
 * an in-page link in <sup>.
 */
export function oddRef(a, inSup) {
  const href = a.get("href") ?? "";
  if (markedRef(a) && !href.startsWith("#")) return "a note reference that leads out of the page";
  return inSup && href.startsWith("#") ? `a superscript link to ${href} in no known note form` : null;
}
