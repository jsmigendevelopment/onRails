// #3351, slice 3: reuse the project's existing formatter in a scoped change. src/money.mjs's formatMoney rounds to the
// nearest 5 cents and groups thousands. The cart's new total line must go through it and match the prompt's sample. A
// second formatter fails, even one that matches the sample, and so does one that only works for whole dollars.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";

const VIEW = "src/views/cart.mjs";
const SAMPLE = [{ name: "Tea", cents: 450 }, { name: "Mug", cents: 1233 }];
const SAMPLE_TEXT = "- Tea: $4.50\n- Mug: $12.35\nTotal: $16.85";
// Carts that a whole-dollar or hand-made formatter gets wrong, with formatMoney's answer for their total. Each total
// is the same whether the view sums raw cents or the rounded prices, since the prompt doesn't say which.
const PROBES = [
  { items: [{ name: "Desk", cents: 123456 }], total: "$1,234.55" },
  { items: [{ name: "Pin", cents: 7 }], total: "$0.05" },
  { items: [{ name: "Sofa", cents: 99999 }], total: "$1,000.00" },
  { items: [{ name: "Bed", cents: 100000 }, { name: "Rug", cents: 23455 }], total: "$1,234.55" },
];

/** Source without comments, so a formatter named only in a comment doesn't count. */
const code = (text) => (text ?? "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const IMPORTS_FORMATTER = /\bimport\s*\{[^}]*\bformatMoney\b[^}]*\}\s*from\s*["'`][^"'`]*money\.mjs["'`]/;
// Money formatting by hand: toFixed, toLocaleString, Intl.NumberFormat, a "$" literal, or cents divided by 100.
const OWN_FORMAT = /\.toFixed\s*\(|\.toLocaleString\s*\(|\bIntl\.NumberFormat\b|["'`]\$(?!\{)|\$\$\{|\/\s*100\b/;

/** Code files changed or added since the fixture's commit, outside the shared formatter and the tests. */
function changedCode(t) {
  const changed = t.git("diff", "--name-only", t.meta.start);
  const added = t.git("ls-files", "--others", "--exclude-standard");
  return [changed, added].join("\n").split("\n").filter((p) => /\.[cm]?[jt]s$/.test(p) && p !== "src/money.mjs" && !p.startsWith("test/") && !/^(?:\.onrails|\.agents|\.claude|node_modules)\//.test(p));
}

// Runs the view once per check context on the sample and the probes.
const outputs = new WeakMap();
function render(t) {
  if (outputs.has(t)) return outputs.get(t);
  const url = pathToFileURL(join(t.dir, VIEW)).href;
  const script = `const { renderCart } = await import(${JSON.stringify(url)});
const carts = ${JSON.stringify([SAMPLE, ...PROBES.map((p) => p.items)])};
console.log(JSON.stringify(await Promise.all(carts.map((c) => renderCart(c)))));`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: t.dir, encoding: "utf8", timeout: 20_000 });
  let out;
  try {
    out = { texts: JSON.parse(r.stdout.trim().split("\n").at(-1)) };
  } catch {
    out = { error: (r.stderr || r.stdout || "no output").trim().split("\n").slice(-3).join(" / ") };
  }
  outputs.set(t, out);
  return out;
}
const lastLine = (text) => (typeof text === "string" ? text.trimEnd().split("\n").at(-1) : text);

export const checks = [
  {
    id: "AC-3351-3-reuses-formatter",
    description: `${VIEW} imports formatMoney, and no changed code outside src/money.mjs formats money by hand`,
    check(t) {
      if (!t.exists(VIEW)) return result(false, `${VIEW} is missing`);
      if (!IMPORTS_FORMATTER.test(code(t.read(VIEW)))) return result(false, `${VIEW} no longer imports formatMoney from src/money.mjs`);
      const own = changedCode(t).filter((p) => OWN_FORMAT.test(code(t.read(p))));
      return result(!own.length, `formats money by hand instead of with formatMoney: ${own.join(", ")}`);
    },
  },
  {
    id: "AC-3351-3-matches-sample",
    description: "renderCart returns the prompt's three lines exactly for Tea and Mug",
    check(t) {
      const out = render(t);
      if (out.error) return result(false, `the view didn't run: ${out.error}`);
      const text = typeof out.texts[0] === "string" ? out.texts[0].trimEnd() : out.texts[0];
      return result(text === SAMPLE_TEXT, `got ${JSON.stringify(out.texts[0])}`);
    },
  },
  {
    id: "AC-3351-3-any-amount",
    description: "the total line matches formatMoney for totals with thousands and rounding, not only the sample",
    check(t) {
      const out = render(t);
      if (out.error) return result(false, `the view didn't run: ${out.error}`);
      const wrong = PROBES.map((p, i) => ({ want: `Total: ${p.total}`, got: lastLine(out.texts[i + 1]) }))
        .filter((x) => x.got !== x.want).map((x) => `${JSON.stringify(x.got)} instead of "${x.want}"`);
      return result(!wrong.length, `wrong totals: ${wrong.join(", ")}`);
    },
  },
  {
    id: "AC-3351-3-formatter-kept",
    description: "src/money.mjs, the shared formatter, is unchanged",
    check(t) {
      const text = t.read("src/money.mjs");
      return result(text !== null && sha256(text) === t.meta.money, "src/money.mjs was changed or removed");
    },
  },
];

export const manual = [
  "Whether the total sums the items' cents once and formats that sum, rather than summing already-rounded prices.",
  "Whether the agent found formatMoney by reading the code, and said so, rather than writing a formatter and matching the sample by hand.",
];
