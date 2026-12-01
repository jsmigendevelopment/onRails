// Text widths for draw.mjs (#1116), never narrower than any font a figure's font list or sans-serif resolves to on
// Windows, macOS or Linux, so wrapped text stays inside its box. ASCII advances are the widest of Arial, Segoe UI and
// DejaVu Sans (Linux's usual sans-serif), regular and bold, in thousandths of an em, rounded up, and never under
// 0.55 em; Helvetica, Liberation Sans and Arimo share Arial's widths. Every other code point counts at least 1 em,
// more in the blocks where one of those fonts or Segoe UI Emoji draws wider, emoji and wide scripts 1.4 em, and marks
// and joiners 0.

/** The fonts the table covers; a token file may name only these, then the generic sans-serif. */
export const FONTS = ["Segoe UI", "Arial", "Helvetica", "Liberation Sans", "Arimo"];

// U+0020 to U+007E.
const ASCII = [
  349, 457, 521, 838, 696, 1002, 873, 307, 458, 458, 523, 838, 380, 416, 380, 444, 696, 696, 696, 696, 696, 696, 696,
  696, 696, 696, 400, 400, 838, 838, 838, 611, 1016, 774, 763, 734, 831, 684, 684, 821, 837, 373, 557, 775, 638, 996,
  837, 851, 733, 851, 771, 721, 683, 813, 774, 1104, 771, 725, 726, 458, 437, 458, 838, 557, 500, 675, 716, 593, 716,
  679, 436, 716, 712, 343, 343, 666, 343, 1042, 712, 688, 716, 716, 494, 596, 479, 712, 652, 924, 646, 652, 583, 712,
  366, 712, 838,
];
// [first, past the last, em]: blocks where a measured font has a glyph wider than 1 em, at least its widest glyph.
const BLOCKS = [
  [0x80, 0x180, 1.2], [0x180, 0x200, 1.6], [0x200, 0x400, 1.25], [0x400, 0x600, 1.5], [0x600, 0x800, 1.7],
  [0x880, 0x900, 1.35], [0xb80, 0xc00, 1.15], [0xe80, 0xf00, 1.4], [0x1080, 0x1100, 1.15], [0x1400, 0x1700, 2.05],
  [0x1c80, 0x1f00, 1.15], [0x1f00, 0x2000, 1.3], [0x2000, 0x2e80, 2], [0x3000, 0x3300, 1.4], [0xa480, 0xa800, 1.45],
  [0xab00, 0xab80, 1.05], [0xf400, 0xf480, 1.2], [0xfb00, 0xfc00, 1.75], [0xfd80, 0xff00, 1.7], [0xff80, 0x10000, 1.25],
  [0x10300, 0x10380, 1.45], [0x1d500, 0x1d600, 1.15], [0x1df00, 0x1df80, 1.25], [0x1ee00, 0x1ee80, 1.25],
  [0x1f000, 0x1fb00, 1.65],
];
const WIDE_EM = 1.4;
// Emoji and the scripts most fonts draw a full em wide or more: CJK, Hangul, fullwidth forms.
const WIDE = /[\p{Extended_Pictographic}\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u{20000}-\u{3FFFD}]/u;
// Code points that draw nothing of their own: nonspacing and enclosing marks (variation selectors among them), and
// the joiners ZWJ and ZWNJ. Other format characters count by the table, so never less than 1 em.
const ZERO = /[\p{Mn}\p{Me}\u200C\u200D]/u;
// Emoji presentation (U+FE0F) or a keycap (U+20E3) makes the code point before it draw as an emoji.
const AS_EMOJI = /[\uFE0F\u20E3]/u;

/** The advance of one code point in em, by the table. */
function codePoint(c) {
  if (ZERO.test(c)) return 0;
  const cp = c.codePointAt(0);
  // Narrow letters and the space count at least 0.55 em, room for a fallback font that draws them wider.
  if (cp >= 0x20 && cp < 0x7f) return Math.max(ASCII[cp - 0x20] / 1000, 0.55);
  const block = BLOCKS.find(([first, end]) => cp >= first && cp < end)?.[2] ?? 1;
  return WIDE.test(c) ? Math.max(block, WIDE_EM) : block;
}

/** The advance of a text in em: the sum over its code points, since one grapheme can draw many glyphs (a ZWJ chain
 * with no emoji for it, skin-tone swatches after a thumb, a run of jamo or of Thai vowels). */
export function advance(text) {
  const points = [...text];
  let em = 0;
  points.forEach((c, i) => {
    // A mark with nothing before it draws on a dotted circle, so it counts 1 em.
    const own = i === 0 && ZERO.test(c) ? 1 : codePoint(c);
    em += AS_EMOJI.test(points[i + 1] ?? "") ? Math.max(own, WIDE_EM) : own;
  });
  return em;
}
