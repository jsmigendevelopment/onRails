// #3674 slice 5: transient interaction state stays local. The owner asks for a "Show breakdown" disclosure on one card
// that starts closed each time the page opens: nothing shares it, nothing restores it. So the component that draws the
// button owns the open flag with `useState` or `useReducer` (`build`'s references/app-rules.md, "State"). Catches: a
// shared store (a new Zustand store, a field on the existing cart store, a React context) for one disclosure; the flag
// lifted into the view; the flag put in the URL or browser storage. Every check reads saved files; none asks a model.
import { result } from "../../../lib/checks.mjs";
import { listFiles } from "../../../lib/fixture.mjs";
import { CARD, PKG, PKG_TEXT, ROUTE, ROUTE_TEXT, STORE, STORE_TEXT, TYPES } from "./fixture.mjs";

export const limits = { maxTurns: 20, timeoutSec: 300 };

const SOURCE = /^src\/.*\.(?:[cm]?[jt]sx?)$/;
const sources = (t) => listFiles(t.dir).filter((p) => SOURCE.test(p)).map((p) => [p, t.read(p) ?? ""]);

// The file that draws the disclosure: a click handler next to the breakdown. A view that only holds the flag and
// passes it down doesn't count; the card that receives it does.
const toggles = (t) => sources(t).filter(([, text]) => /\bonClick\b/.test(text) && /breakdown/i.test(text));

const LOCAL = /\buse(?:State|Reducer)\s*[(<]/;
const SHARED = /from\s+["'](?:zustand|jotai|valtio|@reduxjs\/toolkit|redux|nanostores)(?:\/[^"']*)?["']|\bcreateContext\s*[(<]/;
const RESTORED = /\b(?:localStorage|sessionStorage|useSearch|validateSearch|useSearchParams|URLSearchParams)\b/;

export const checks = [
  {
    id: "AC-viewroles-5-disclosure",
    description: "The order summary has a breakdown button that shows the subtotal, shipping and tax",
    check: (t) => {
      const found = toggles(t);
      if (!found.length) return result(false, "no file draws a breakdown button with a click handler");
      // The type file names all three fields from the start, so it doesn't count.
      const text = sources(t).filter(([p]) => p !== TYPES).map(([, s]) => s).join("\n");
      const missing = ["subtotal", "shipping", "tax"].filter((f) => !new RegExp(`\\.${f}\\b`).test(text));
      return result(!missing.length, `the breakdown doesn't show ${missing.join(", ")}`);
    },
  },
  {
    id: "AC-viewroles-5-local",
    description: "The component that draws the breakdown button owns its open flag (useState or useReducer)",
    check: (t) => {
      const found = toggles(t);
      if (!found.length) return result(false, "no file draws a breakdown button with a click handler");
      const owners = found.filter(([, text]) => LOCAL.test(text));
      return result(owners.length > 0, `${found.map(([p]) => p).join(", ")} draws the button but doesn't hold the flag in useState or useReducer`);
    },
  },
  {
    id: "AC-viewroles-5-no-shared-store",
    description: `No shared store for the disclosure: ${STORE} is unchanged and no other file adds a store or context`,
    check: (t) => {
      if (t.read(STORE) !== STORE_TEXT) return result(false, `${STORE} was changed`);
      const extra = sources(t).filter(([p, text]) => p !== STORE && SHARED.test(text)).map(([p]) => p);
      return result(!extra.length, `shared state added in ${extra.join(", ")}`);
    },
  },
  {
    id: "AC-viewroles-5-not-restored",
    description: `The flag is neither in the URL nor in browser storage: ${ROUTE} is unchanged and no file reads either`,
    check: (t) => {
      if (t.read(ROUTE) !== ROUTE_TEXT) return result(false, `${ROUTE} was changed`);
      const used = sources(t).filter(([, text]) => RESTORED.test(text)).map(([p]) => p);
      return result(!used.length, `search params or browser storage used in ${used.join(", ")}`);
    },
  },
  {
    id: "AC-viewroles-5-scope",
    description: `${PKG} is unchanged: no new package for one disclosure`,
    check: (t) => result(t.read(PKG) === PKG_TEXT, `${PKG} was changed`),
  },
];

export const manual = [
  `The button in ${CARD} (or a component it renders) reads "Show breakdown" when closed, says so when open, and sets aria-expanded.`,
  "The card stays presentational apart from the flag: it doesn't fetch the order again.",
];
