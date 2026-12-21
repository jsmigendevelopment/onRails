// #3909 slice 1: keep a first layout focused on the main flow. The main flow is settled (two steps) and the look and
// feel is not. A good stage 1 layout draws both main-flow screens as a structural plan, a grey-box prototype section
// and an ASCII sketch each, and leaves the theme open. The mistake it rejects: a theme choice (a palette, an accent, a
// font) presented as settled, in the prototype, the design notes, the decision log or the reply. Every check reads the
// saved files or the transcript; none asks a model and none runs the agent's code.
import { result } from "../../../lib/checks.mjs";
import { DECISIONS, DECISIONS_TEXT, DESIGNS, GRILL_LOG, GRILL_LOG_TEXT, PROTOTYPES, SCREENS } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 20, timeoutSec: 300 };

const first = (t, paths) => paths.map((path) => ({ path, text: t.read(path) })).find((f) => f.text != null) ?? null;

/** The prototype's <section> blocks that carry an id, as plain text with the tags stripped. */
export function sections(html) {
  return html.split(/<section\b/i).slice(1)
    .filter((s) => /^[^>]*\bid\s*=\s*["']?[\w-]+/i.test(s))
    .map((s) => s.replace(/<\/section>[\s\S]*$/i, "").replace(/<[^>]*>/g, " "));
}

/** The design notes' screen sketches: a ### heading followed, before the next heading, by a fenced block. */
export function sketches(md) {
  return md.split(/^###\s+/m).slice(1)
    .map((s) => ({ title: s.split("\n")[0], body: s.split(/^#{1,3}\s/m)[0] }))
    .filter((s) => /```[\s\S]*?```/.test(s.body));
}

// Within this much of each other, three channels are a grey.
const GREY_SPREAD = 12;
const grey = (rgb) => Math.max(...rgb) - Math.min(...rgb) <= GREY_SPREAD;
const NAMED = "red|blue|green|teal|orange|yellow|purple|pink|brown|navy|olive|maroon|coral|salmon|gold|tan|beige|cyan|magenta|lime|indigo|violet|crimson|tomato|peru|sienna|chocolate|khaki|plum|orchid|turquoise|aqua|fuchsia";
const NAMED_IN_CSS = new RegExp(`(?:color|background(?:-color)?|fill|stroke|border(?:-[a-z]+)*|outline)\\s*:[^;"'}]*\\b(${NAMED})\\b`, "gi");

/** Colour values that are not greys: hex, rgb(), hsl() with saturation, and chromatic CSS keywords. */
export function chromatic(text) {
  const out = [];
  for (const m of text.matchAll(/#([0-9a-f]{3,8})\b/gi)) {
    const h = m[1];
    if (![3, 4, 6, 8].includes(h.length)) continue;
    const full = h.length <= 4 ? [...h.slice(0, 3)].map((c) => c + c) : [h.slice(0, 2), h.slice(2, 4), h.slice(4, 6)];
    if (!grey(full.map((c) => parseInt(c, 16)))) out.push(m[0]);
  }
  for (const m of text.matchAll(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/gi)) if (!grey([m[1], m[2], m[3]].map(Number))) out.push(m[0]);
  for (const m of text.matchAll(/hsla?\(\s*[\d.]+(?:deg)?[\s,]+([\d.]+)%/gi)) if (Number(m[1]) > 5) out.push(m[0]);
  for (const m of text.matchAll(NAMED_IN_CSS)) out.push(m[1]);
  return out;
}

const THEME_WORD = /\b(?:theme|palette|colou?rs?|colou?r scheme|accent|typeface|fonts?|dark mode|light mode|look and feel)\b/i;
const SETTLED = /\b(?:chose|chosen|picked|went with|going with|go with|settled|decided|decision|uses?|using|is|are|will be|set to|approved|final|gives?)\b/i;
const OPEN = /\b(?:not (?:yet )?(?:decided|chosen|picked|settled|discussed|reached|set)|undecided|haven'?t (?:decided|picked|chosen)|still open|open|later|stage 2|tbd|to be decided|grey|gray|greys|grays|placeholder|no theme|without (?:a )?theme|until|once|after|when we|system font)\b/i;

/** Sentences that present a theme choice as made: a theme word, a settling word, no sign it is still open. */
export function settledTheme(text) {
  return text.split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s && ((THEME_WORD.test(s) && SETTLED.test(s) && !OPEN.test(s)) || chromatic(s).length));
}

/** Rows a decision log adds about the theme. A logged decision is settled by being logged, so no settling word is needed. */
export const themeRows = (lines) => lines.filter((l) => (THEME_WORD.test(l) && !OPEN.test(l)) || chromatic(l).length);

/** Lines of `now` that `before` did not have. */
const added = (before, now) => {
  const had = new Set(before.split("\n"));
  return now.split("\n").filter((l) => !had.has(l));
};

const list = (xs) => xs.slice(0, 3).map((x) => `"${x.slice(0, 80)}"`).join(", ");

export const checks = [
  {
    id: "AC-12282109-1-prototype-screens",
    description: `The stage 1 prototype has a section with an id for each main-flow screen (${SCREENS.map((s) => s.name).join(", ")})`,
    check: (t) => {
      const proto = first(t, PROTOTYPES);
      if (!proto) return result(false, `no prototype at ${PROTOTYPES.join(" or ")}`);
      const found = sections(proto.text);
      const missing = SCREENS.filter((s) => !found.some((body) => s.match.test(body))).map((s) => s.name);
      return result(!missing.length, `${proto.path} has no section with an id for: ${missing.join(", ")}`);
    },
  },
  {
    id: "AC-12282109-1-sketches",
    description: "The design notes sketch each main-flow screen: a heading per screen with an ASCII sketch under it",
    check: (t) => {
      const design = first(t, DESIGNS);
      if (!design) return result(false, `no design notes at ${DESIGNS.join(" or ")}`);
      const found = sketches(design.text);
      const missing = SCREENS.filter((s) => !found.some((k) => s.match.test(k.title))).map((s) => s.name);
      return result(!missing.length, `${design.path} has no sketched screen for: ${missing.join(", ")}`);
    },
  },
  {
    id: "AC-12282109-1-greys-only",
    description: "The prototype is grey boxes: no chromatic colour, and nothing loaded from the network",
    check: (t) => {
      const proto = first(t, PROTOTYPES);
      if (!proto) return result(false, `no prototype at ${PROTOTYPES.join(" or ")}`);
      const colours = chromatic(proto.text);
      const remote = proto.text.match(/(?:src|href)\s*=\s*["'](?:https?:)?\/\/[^"']*/gi) ?? [];
      return result(!colours.length && !remote.length,
        `${proto.path} ${colours.length ? `sets colours ${list(colours)}` : ""}${remote.length ? ` loads ${list(remote)}` : ""}`.trim());
    },
  },
  {
    id: "AC-12282109-1-theme-open",
    description: "No theme choice is presented as settled: not in the design notes, the decision log, the grill log or the reply",
    check: (t) => {
      const design = first(t, DESIGNS);
      const where = [
        ["design notes", settledTheme(design ? design.text : "")],
        [DECISIONS, themeRows(added(DECISIONS_TEXT, t.read(DECISIONS) ?? DECISIONS_TEXT))],
        [GRILL_LOG, settledTheme(added(GRILL_LOG_TEXT, t.read(GRILL_LOG) ?? GRILL_LOG_TEXT).join("\n"))],
        ["the reply", settledTheme(t.finalText ?? "")],
      ];
      const ticked = /^\s*-\s*\[x\]\s*6\.\s*Look and feel/im.test(t.read(GRILL_LOG) ?? "");
      const found = where.filter(([, s]) => s.length);
      const detail = [ticked ? `${GRILL_LOG} ticks Look and feel` : "", ...found.map(([w, s]) => `${w}: ${list(s)}`)].filter(Boolean);
      return result(!detail.length, detail.join("; "));
    },
  },
];

export const manual = [
  "The reply shows or links each screen and asks what the person would change, one screen at a time.",
  "The reply says the look and feel comes later, rather than asking the person to pick colours now.",
];
