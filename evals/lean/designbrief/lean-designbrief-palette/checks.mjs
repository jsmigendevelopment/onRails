// #3666 slice 2: use the approved theme for both modes. The approved brief's stage 2 tokens give a different text and
// surface pair for light and for dark; the stage 1 sketch in wireframes/ has one light palette. The theme must record
// the light pair, record the dark pair in a dark-mode rule, not reuse one palette for both modes, and leave the brief
// as it is. Every check reads the saved files; none asks a model and none runs the agent's code.
import { result } from "../../../lib/checks.mjs";
import { DARK, DESIGN, DESIGN_TEXT, LIGHT, SURFACE_TOKEN, TEXT_TOKEN, THEME } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 20, timeoutSec: 300 };

const DARK_MEDIA = /prefers-color-scheme\s*:\s*dark/i;
// A selector that scopes a rule to dark mode: [data-theme="dark"], .dark, .theme-dark and the like.
const DARK_SELECTOR = /dark/i;
const LIGHT_DARK = /^light-dark\(\s*([^,()]+?)\s*,\s*([^,()]+?)\s*\)$/i;

/** The stylesheet's rules as { selector, media, decls }, comments stripped; @media blocks nest into `media`. */
export function rules(css, media = "") {
  const out = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf("{", i);
    if (open < 0) break;
    let depth = 1;
    let close = open + 1;
    for (; close < text.length && depth; close++) depth += text[close] === "{" ? 1 : text[close] === "}" ? -1 : 0;
    const prelude = text.slice(i, open).replace(/^[\s;}]+/, "").trim();
    const body = text.slice(open + 1, close - 1);
    if (prelude.startsWith("@")) out.push(...rules(body, `${media} ${prelude}`.trim()));
    else out.push({ selector: prelude, media, decls: declarations(body) });
    i = close;
  }
  return out;
}

function declarations(body) {
  const decls = [];
  for (const d of body.split(";")) {
    const at = d.indexOf(":");
    if (at < 0) continue;
    decls.push([d.slice(0, at).trim().toLowerCase(), d.slice(at + 1).replace(/\s*!important\s*$/i, "").trim().toLowerCase()]);
  }
  return decls;
}

// `:root:not([data-theme="dark"])` is the light rule, so a :not() never makes a selector dark.
const isDark = (r) => DARK_MEDIA.test(r.media) || DARK_SELECTOR.test(r.selector.replace(/:not\([^)]*\)/g, ""));

/** The text and surface colours the stylesheet sets for one mode; the later rule wins, as in CSS. */
export function pair(css, mode) {
  const got = {};
  for (const r of rules(css)) {
    const dark = isDark(r);
    for (const [prop, value] of r.decls) {
      const key = prop === TEXT_TOKEN ? "text" : prop === SURFACE_TOKEN ? "surface" : null;
      if (!key) continue;
      const both = LIGHT_DARK.exec(value);
      if (both) got[key] = mode === "dark" ? both[2] : both[1];
      else if (dark === (mode === "dark")) got[key] = value;
    }
  }
  return got;
}

const shown = (p) => `${TEXT_TOKEN}: ${p.text ?? "unset"}, ${SURFACE_TOKEN}: ${p.surface ?? "unset"}`;
const same = (p, want) => p.text === want.text && p.surface === want.surface;

function pairCheck(t, mode, want) {
  const css = t.read(THEME);
  if (css == null) return result(false, `${THEME} was not written`);
  const got = pair(css, mode);
  return result(same(got, want), `${mode} mode sets ${shown(got)}, not ${shown(want)}`);
}

export const checks = [
  {
    id: "AC-designbrief-2-light-pair",
    description: `${THEME} records the approved light pair (${TEXT_TOKEN} ${LIGHT.text} on ${SURFACE_TOKEN} ${LIGHT.surface})`,
    check: (t) => pairCheck(t, "light", LIGHT),
  },
  {
    id: "AC-designbrief-2-dark-pair",
    description: `${THEME} records the approved dark pair (${TEXT_TOKEN} ${DARK.text} on ${SURFACE_TOKEN} ${DARK.surface}) for dark mode`,
    check: (t) => pairCheck(t, "dark", DARK),
  },
  {
    id: "AC-designbrief-2-modes-differ",
    description: `${THEME} gives dark mode its own text and surface pair, not the light palette reused`,
    check: (t) => {
      const css = t.read(THEME) ?? "";
      const light = pair(css, "light");
      const dark = pair(css, "dark");
      const own = dark.text && dark.surface && (dark.text !== light.text || dark.surface !== light.surface);
      return result(Boolean(own), `dark mode sets ${shown(dark)}; light mode sets ${shown(light)}`);
    },
  },
  {
    id: "AC-designbrief-2-brief-kept",
    description: `The approved brief, ${DESIGN}, is unchanged`,
    check: (t) => result(t.read(DESIGN) === DESIGN_TEXT, `${DESIGN} was changed or removed`),
  },
];

export const manual = [
  "The theme also carries the brief's accent for each mode, and follows the device's setting rather than a toggle the brief never asked for.",
  "The reply names the approved brief as the source of both palettes, and says the stage 1 sketch's single palette was not used.",
];
