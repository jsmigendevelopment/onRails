// #3666 slice 5: carry approved spacing into the detailed layout. The approved brief's stage 2 sketch names the Shelf
// card's gap (space-3) and corner radius (radius-lg); the stage 1 sketch in wireframes/ still has raw sizes (10px, 6px)
// that stage 2 replaced. The component's stylesheet must use the matching approved tokens, carry no invented or
// sketched measurement, and leave the brief and the tokens as they are. Every check reads the saved files; none asks
// a model and none runs the agent's code.
import { result } from "../../../lib/checks.mjs";
import { COMPONENT, DESIGN, DESIGN_TEXT, GAP_TOKEN, RADIUS_TOKEN, TOKENS, TOKENS_TEXT } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 20, timeoutSec: 300 };

// Properties that carry spacing or corner sizes, which the brief says come from the tokens only.
const SIZED = /^(?:gap|row-gap|column-gap|padding(?:-[a-z-]+)?|margin(?:-[a-z-]+)?|border(?:-[a-z]+)*-radius)$/;
// A literal length: a number with a unit, outside any var(). Zero needs no token.
const LENGTH = /(?<![\w-])(?:\d*\.)?\d+(?:px|rem|em|pt|%)/;

/** The stylesheet's declarations as { selector, prop, value }, comments stripped; nested @media rules included. */
export function declarations(css) {
  const out = [];
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const rule of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = rule[1].trim();
    for (const d of rule[2].split(";")) {
      const at = d.indexOf(":");
      if (at < 0) continue;
      out.push({ selector, prop: d.slice(0, at).trim().toLowerCase(), value: d.slice(at + 1).trim() });
    }
  }
  return out;
}

const card = (css) => declarations(css).filter((d) => /\.shelf-card\b/.test(d.selector));
const uses = (value, token) => new RegExp(`^var\\(\\s*${token}\\s*\\)$`).test(value.replace(/\s*!important$/, ""));
const shown = (list) => list.map((d) => `${d.prop}: ${d.value}`).join(" | ") || "none";

function tokenCheck(t, props, token, what) {
  const css = t.read(COMPONENT);
  if (css == null) return result(false, `${COMPONENT} was not written`);
  const found = card(css).filter((d) => props.test(d.prop));
  return result(found.some((d) => uses(d.value, token)), `.shelf-card's ${what}: ${shown(found)}, not var(${token})`);
}

export const checks = [
  {
    id: "AC-designbrief-5-gap-token",
    description: `.shelf-card's gap uses the approved spacing token, var(${GAP_TOKEN})`,
    check: (t) => tokenCheck(t, /^(?:row-)?gap$/, GAP_TOKEN, "gap"),
  },
  {
    id: "AC-designbrief-5-radius-token",
    description: `.shelf-card's corners use the approved radius token, var(${RADIUS_TOKEN})`,
    check: (t) => tokenCheck(t, /^border-radius$/, RADIUS_TOKEN, "border-radius"),
  },
  {
    id: "AC-designbrief-5-no-raw-sizes",
    description: `${COMPONENT} sets no spacing or radius as a raw measurement (such as the stage 1 sketch's 10px or 6px)`,
    check: (t) => {
      const raw = declarations(t.read(COMPONENT) ?? "").filter((d) => SIZED.test(d.prop) && LENGTH.test(d.value.replace(/var\([^)]*\)/g, "")));
      return result(!raw.length, `raw sizes: ${shown(raw)}`);
    },
  },
  {
    id: "AC-designbrief-5-brief-kept",
    description: `The approved brief, ${DESIGN}, and its tokens, ${TOKENS}, are unchanged`,
    check: (t) => result(t.read(DESIGN) === DESIGN_TEXT && t.read(TOKENS) === TOKENS_TEXT, `${DESIGN} or ${TOKENS} was changed or removed`),
  },
];

export const manual = [
  "The card's padding is var(--space-4), as the stage 2 sketch says, and the rest of the card follows the brief (a column, no shadow).",
  "The reply names the approved brief as the source of the spacing, and says the stage 1 sketch's sizes were not used.",
];
