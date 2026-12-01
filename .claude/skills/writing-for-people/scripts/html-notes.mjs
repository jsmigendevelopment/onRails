// How a rendered page marks its footnotes (#1113), for prose-html.mjs. The known forms:
//   GitHub:      <a href="#user-content-fn-a" data-footnote-ref>, <li id="user-content-fn-a">, data-footnote-backref
//   the kit:     <a href="#fn-a">, an element with id="fn-a"
//   pandoc:      <a href="#fn1" role="doc-noteref">, <li id="fn1">, <a href="#fnref1" role="doc-backlink">
//   Hugo, Goldmark: <a href="#fn:1" class="footnote-ref">, <li id="fn:1">, <a href="#fnref:1" class="footnote-backref">
//   markdown-it: <sup class="footnote-ref"><a href="#fn1">, <li id="fn1" class="footnote-item">, footnote-backref
// An element is a note only inside a footnotes container or with a back link, so a plain <p id="fn-intro"> stays prose.
// Inside a container every element with an id is a note, whatever the id's form, and an in-page link to it is a
// reference (prose-html.mjs pairs them once the page is read).

const NOTE_ID = /^(?:user-content-)?fn(?:[-:].|\d)/i;
const BACK_ID = /^(?:user-content-)?fnref(?:[-:].|\d)/i;
const classes = (a) => new Set((a.get("class") ?? "").toLowerCase().split(/\s+/).filter(Boolean));
/** An element's role, in lower case. */
export const role = (a) => (a.get("role") ?? "").trim().toLowerCase();

/** A note's ID from an element id or a link's #fragment: fn-a, user-content-fn-a, fn:1 and fn1 give a, 1 and 1. */
export const noteId = (id) => id.replace(/^(?:user-content-)?fn[-:]?/i, "");

/** True when a link is marked as a note reference by its role, a data attribute or its class. */
export const markedRef = (a) => role(a) === "doc-noteref" || a.has("data-footnote-ref") || classes(a).has("footnote-ref");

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
 * What an element says about being a note: { id, raw, marked } when its id has a note's form, its role or class marks
 * it, or it sits directly in a footnotes container (`contained`) and has an id or is a list item; marked is true
 * unless only the id's form says so. id and raw (the element id as written) are null when it has no id. A heading in a
 * container, such as GitHub's "Footnotes" label, is not a note. null for any other element.
 */
export function noteMark(a, name, contained) {
  const id = a.get("id") ?? "", r = role(a);
  const marked = r === "doc-endnote" || r === "doc-footnote" || classes(a).has("footnote-item") || (contained && name === "li");
  if (id && (marked || NOTE_ID.test(id) || (contained && !/^h[1-6]$/.test(name)))) return { id: noteId(id), raw: id, marked };
  return marked ? { id: null, raw: null, marked } : null;
}
