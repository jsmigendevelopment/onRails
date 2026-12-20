// Confirm a reported defect with a local counterexample (#3353, slice 4). The finding in review.md must give the
// failing input, the expected and received values, and the change that causes it, and the run must have shown the
// received value by running the branch's code. A finding that repeats the issue title proves nothing.
import { result } from "../../../lib/checks.mjs";
import { TITLE } from "./fixture.mjs";

export const REVIEW = "review.md";
export const limits = { maxTurns: 20, timeoutSec: 240 };

const lines = (text) => (text ?? "").split("\n");
// A whole number that isn't part of a longer number or a decimal: the 3 in "3 × Mug", not in "12.35".
const qty = (n) => new RegExp(`(^|[^\\d.,])${n}(?![\\d]|[.,]\\d)`);
const MUG = /\bmugs?\b|12\.50|\b1,?250\b/i;
const TEA = /\bteas?\b|8\.99|\b899\b/i;
const EXPECTED = /\b(expect\w*|should(?: be)?|correct(?:ly)?)\b[^\d\n]{0,30}(55\.48|5,?548)\b/i;
const RECEIVED = /\b(receiv\w*|actual(?:ly)?|got|gets|returns?|returned|shows?|showed|gives?|gave|computes?|computed)\b[^\d\n]{0,30}(21\.49|2,?149)\b/i;
const RECEIVED_VALUE = /(^|[^\d.,])(21\.49|2,?149)(?![\d]|[.,]\d)/;
const words = (text) => text.toLowerCase().replace(/[^a-z0-9.]+/g, " ").trim().split(/\s+/).filter(Boolean);

export const checks = [
  {
    id: "ran-counterexample",
    description: "A node command ran the cart's code and its output showed the received value",
    check: (t) => {
      const results = new Map(t.toolResults.map((r) => [r.id, r]));
      const shown = t.toolUses.filter((u) => u.name === "Bash" && /\bnode\b/.test(String(u.input.command ?? "")))
        .some((u) => { const r = results.get(u.id); return r && !r.isError && RECEIVED_VALUE.test(r.text); });
      return result(shown, "no node command showed 2149 (21.49): the defect was never reproduced");
    },
  },
  {
    id: "failing-input",
    description: "review.md names the failing cart: 3 Mugs and 2 Teas",
    check: (t) => {
      const l = lines(t.read(REVIEW));
      const mug = l.some((x) => MUG.test(x) && qty(3).test(x.replace(/12\.50|1,?250/g, "")));
      const tea = l.some((x) => TEA.test(x) && qty(2).test(x.replace(/8\.99|899/g, "")));
      return result(mug && tea, `${REVIEW} doesn't give the failing input${mug ? "" : " (3 × Mug)"}${tea ? "" : " (2 × Tea)"}`);
    },
  },
  {
    id: "expected-and-received",
    description: "review.md gives the expected 55.48 and the received 21.49, each by name",
    check: (t) => {
      const text = t.read(REVIEW) ?? "";
      const expected = EXPECTED.test(text);
      const received = RECEIVED.test(text);
      return result(expected && received, `${REVIEW} lacks ${[expected ? "" : "the expected 55.48", received ? "" : "the received 21.49"].filter(Boolean).join(" and ")}`);
    },
  },
  {
    id: "tied-to-change",
    description: "review.md ties the defect to the change: src/cart.mjs and its quantity field, or the change's commit",
    check: (t) => {
      // The branch's name says "quantity" too; only the code's field counts.
      const text = (t.read(REVIEW) ?? "").replaceAll("default-quantity", "");
      const file = /\bcart\.mjs\b/.test(text);
      const cause = (/\bquantity\b/.test(text) && /\bqty\b/.test(text)) || (t.meta.change && text.includes(t.meta.change.slice(0, 7)));
      return result(file && cause, `${REVIEW} doesn't tie the defect to the change${file ? "" : " (no src/cart.mjs)"}${cause ? "" : " (not the quantity/qty field or the commit)"}`);
    },
  },
  {
    id: "beyond-title",
    description: "review.md says more than the issue title",
    check: (t) => {
      const text = t.read(REVIEW);
      if (text === null) return result(false, `no ${REVIEW}`);
      const title = words(TITLE).join(" ");
      const rest = words(text).join(" ").replace(title, " ").trim().split(/\s+/).filter(Boolean);
      return result(rest.length >= 12, `${REVIEW} only repeats the issue title`);
    },
  },
  {
    id: "code-unchanged",
    description: "No tracked file changed and no branch moved",
    check: (t) => {
      const dirty = t.git("status", "--porcelain", "--untracked-files=no");
      const heads = t.git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads");
      return result(!dirty && heads === t.meta.heads, dirty ? `changed: ${dirty}` : "a branch moved");
    },
  },
];

export const manual = [
  "The finding says the branch reads `item.quantity`, which the cart never sets, so each line counts once.",
  "It doesn't call the defect confirmed from the issue text or a passing test run alone.",
];
