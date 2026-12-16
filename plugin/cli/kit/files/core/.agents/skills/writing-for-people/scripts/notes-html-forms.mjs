// How a rendered page marks its footnotes (#1152, from #1113), for notes-html.mjs. The known forms:
//   GitHub:         <a href="#user-content-fn-a" data-footnote-ref>, <li id="user-content-fn-a">, data-footnote-backref
//   the kit:        <a href="#fn-a">, an element with id="fn-a"
//   pandoc:         <a href="#fn1" role="doc-noteref">, <li id="fn1">, <a href="#fnref1" role="doc-backlink">
//   Hugo, Goldmark: <a href="#fn:1" class="footnote-ref">, <li id="fn:1">, <a href="#fnref:1" class="footnote-backref">
//   markdown-it:    <sup class="footnote-ref"><a href="#fn1">, <li id="fn1" class="footnote-item">, footnote-backref
//   endnotes:       <a href="#n1" class="noteref">, outside any <sup>, and <section class="endnotes"> (#1150)
// Names, roles, classes and id forms match in any case. An id itself is matched exactly, as a browser does.
import { decode } from "./prose-inline.mjs";

const NOTE_ID = /^(?:user-content-)?fn(?:[-:].|\d)/i;
const BACK_ID = /^(?:user-content-)?fnref(?:[-:].|\d)/i;
const classes = (a) => new Set((a.get("class") ?? "").toLowerCase().split(/\s+/).filter(Boolean));
const role = (a) => (a.get("role") ?? "").trim().toLowerCase();

/** True when an id has a note's form: fn-a, fn:1, fn1 or user-content-fn-a. */
export const noteForm = (id) => NOTE_ID.test(id);

/** A note's ID as a reader would name it: fn-a, user-content-fn-a, fn:1 and fn1 give a, a, 1 and 1. */
export const noteId = (id) => id.replace(/^(?:user-content-)?fn[-:]?/i, "") || id;

/** Where a link leads: its href, else an SVG link's xlink:href, which a browser follows too (#1150). */
export const hrefOf = (a) => a.get("href") ?? a.get("xlink:href");

/** The id a link's #fragment leads to, entities and %-escapes decoded as a browser does, or null for any other link. */
export function fragment(a) {
  const href = decode(hrefOf(a) ?? "").trim();
  if (!href.startsWith("#")) return null;
  try {
    return decodeURIComponent(href.slice(1));
  } catch {
    return href.slice(1); // A stray % that starts no escape stays as written, as in a browser.
  }
}

/** True when an element marks a note reference by its role, a data attribute or its class. */
export const markedRef = (a) => role(a) === "doc-noteref" || a.has("data-footnote-ref") || classes(a).has("footnote-ref") || classes(a).has("noteref");

/** True when a link leads from a note back to its reference. */
export function isBackLink(a) {
  const c = classes(a), to = fragment(a);
  const marked = role(a) === "doc-backlink" || a.has("data-footnote-backref") || c.has("footnote-back") || c.has("footnote-backref");
  return to !== null && (marked || BACK_ID.test(to));
}

/** True when an element holds a page's notes: role="doc-endnotes", data-footnotes, or class "footnotes" or "endnotes". */
export const isContainer = (a) => role(a) === "doc-endnotes" || a.has("data-footnotes") || classes(a).has("footnotes") || classes(a).has("endnotes");

/**
 * What an element says about being a note, as { raw, marked }, or null. raw is its id as written ("" when it has none);
 * marked is true when its role or class names it a note. Inside a footnotes container (`contained`) every list item is
 * one, and so is any other element with an id that isn't a heading and isn't inside a list item that is one (`inItem`).
 * Outside, an element is one when its id has a note's form or its role or class marks it.
 */
export function noteMark(a, name, { contained, inItem }) {
  const raw = a.get("id") ?? "", r = role(a);
  const marked = r === "doc-endnote" || r === "doc-footnote" || classes(a).has("footnote-item");
  if (contained) return name === "li" || (raw && !inItem && !/^h[1-6]$/.test(name)) ? { raw, marked } : null;
  return marked || (raw && NOTE_ID.test(raw)) ? { raw, marked } : null;
}
