// Text widths for draw.mjs (#1116), never narrower than the fonts a figure may name, so wrapped text stays inside its
// box. ASCII advances are the widest of Arial, Arial Bold, Segoe UI and Segoe UI Bold, in thousandths of an em,
// rounded up, and never under 0.55 em; Helvetica, Liberation Sans and Arimo share Arial's widths. Every other
// character counts as at least 1 em, more in the blocks where one of those fonts or Segoe UI Emoji draws wider, and
// emoji and wide scripts 1.4 em.

/** The fonts the table covers; a token file may name only these, then the generic sans-serif. */
export const FONTS = ["Segoe UI", "Arial", "Helvetica", "Liberation Sans", "Arimo"];

// U+0020 to U+007E.
const ASCII = [
  278, 334, 494, 593, 576, 890, 850, 293, 370, 370, 456, 708, 278, 405, 278, 444, 576, 576, 576, 576, 576, 576, 576, 576,
  576, 576, 334, 334, 708, 708, 708, 611, 1016, 723, 723, 723, 738, 667, 611, 778, 767, 317, 557, 723, 611, 958, 791, 778,
  667, 778, 723, 667, 611, 724, 667, 1005, 667, 667, 611, 370, 437, 370, 708, 557, 334, 557, 621, 557, 620, 557, 384, 620,
  611, 285, 285, 560, 285, 917, 611, 612, 621, 620, 398, 557, 390, 611, 557, 798, 557, 557, 500, 390, 327, 390, 708,
];
// [first, past the last, em]: blocks where a measured font has a glyph wider than 1 em, by its widest glyph.
const BLOCKS = [
  [0x100, 0x180, 1.05], [0x180, 0x200, 1.35], [0x280, 0x300, 1.25], [0x380, 0x400, 1.05], [0x400, 0x480, 1.5],
  [0x480, 0x500, 1.15], [0x500, 0x580, 1.5], [0x580, 0x600, 1.05], [0x600, 0x680, 1.7], [0x680, 0x700, 1.35],
  [0x700, 0x780, 1.2], [0x880, 0x900, 1.35], [0xb80, 0xc00, 1.15], [0x1080, 0x1100, 1.15], [0x1c80, 0x1d00, 1.1],
  [0x1e80, 0x2000, 1.1], [0x2000, 0x2e00, 1.4], [0x2e00, 0x2e80, 2], [0x3000, 0x3300, 1.4], [0xa480, 0xa500, 1.05],
  [0xa600, 0xa800, 1.4], [0xab00, 0xab80, 1.05], [0xfb00, 0xfb80, 1.55], [0xfb80, 0xfc00, 1.2], [0xfd80, 0xfe00, 1.7],
  [0xfe00, 0xff00, 1.4], [0xff80, 0x10000, 1.25], [0x1df00, 0x1df80, 1.25], [0x1f000, 0x1fb00, 1.4],
];
const WIDE_EM = 1.4;
// Emoji, keycaps and emoji presentation (U+FE0F, U+20E3), and the scripts most fonts draw a full em wide or more:
// CJK, Hangul, fullwidth forms.
const WIDE = /[\uFE0F\u20E3\p{Extended_Pictographic}\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u{20000}-\u{3FFFD}]/u;

/** The advance of one grapheme in em: its first character's, since combining marks add none. */
export function advance(grapheme) {
  const cp = grapheme.codePointAt(0);
  if (WIDE.test(grapheme)) return WIDE_EM;
  // Narrow letters and the space count at least 0.55 em, room for a fallback font that draws them wider.
  if (cp >= 0x20 && cp < 0x7f) return Math.max(ASCII[cp - 0x20] / 1000, 0.55);
  return BLOCKS.find(([first, end]) => cp >= first && cp < end)?.[2] ?? 1;
}
