// What a browser doesn't show on a rendered page (#1152, from #1113), for notes-html.mjs: comments, script, style,
// template and nav, blanked in document order, each character but a newline made a space, and CDATA. One pass with
// one pattern, so the step is linear. SVG and MathML are tracked only to tell a real CDATA section (#1150).
const HIDE = /<!--|<!\[CDATA\[|<[!?]|<(script|style|template|nav)(?=[\s/>])|<(\/?)(?:svg|math)(?=[\s/>])[^<>]*>/gi;
const ENCODE = { "<": "&lt;", ">": "&gt;", "&": "&amp;" };
const blank = (s) => s.replace(/[^\n]/g, " ");

/**
 * The page with what a browser doesn't show blanked, in document order, so a <!-- inside a script hides nothing after
 * it. A CDATA section is text in an x-cdata element, its < > & written as entities, marked stray outside SVG and
 * MathML, and markup where it holds markup, a link or a URL. Something left open hides nothing, and its kind isn't searched for again.
 */
export function hideHidden(src) {
  const lower = src.toLowerCase(), dead = new Set();
  let out = "", last = 0, foreign = 0;
  HIDE.lastIndex = 0;
  for (let m = HIDE.exec(src); m; m = HIDE.exec(src)) {
    if (m[2] !== undefined) {
      if (m[2]) foreign = Math.max(0, foreign - 1);
      else if (!m[0].endsWith("/>")) foreign++;
      continue;
    }
    // <!--> and <!---> are whole comments. CDATA is upper case only: any other <! runs to the next >, as in a browser.
    const cdata = m[0] === "<![CDATA[";
    const close = m[1] ? `</${m[1].toLowerCase()}` : m[0] === "<!--" ? "-->" : cdata ? "]]>" : ">";
    const at = dead.has(close) ? -1 : lower.indexOf(close, m.index + (m[0] === "<!--" ? 2 : m[0].length));
    if (at < 0) {
      dead.add(close);
      continue;
    }
    const end = close.startsWith("</") ? (lower.indexOf(">", at) + 1 || src.length) : at + close.length;
    // Only inside SVG or MathML is it a CDATA section: elsewhere a browser ends it at the first >, so what it hides
    // here may be shown. It is marked stray, for the reader to flag (#1150). SVG is read from the raw text, so an <svg>
    // in an attribute or a <textarea>, or an HTML element that ends the SVG, can make body CDATA look like SVG's: one
    // that holds markup, a link or a URL (a scheme, or a bare www. as notes-html.mjs reads one) is marked too,
    // wherever it sits, so a hidden title fails closed.
    const text = cdata ? src.slice(m.index + 9, at) : "";
    const mark = foreign === 0 ? " stray" : /<|href|:\/\/|\bwww\./i.test(text) ? " markup" : "";
    const inner = cdata ? `<x-cdata${mark}>${text.replace(/[<>&]/g, (c) => ENCODE[c])}</x-cdata>` : blank(src.slice(m.index, end));
    out += src.slice(last, m.index) + inner;
    last = HIDE.lastIndex = end;
  }
  return out + src.slice(last);
}
