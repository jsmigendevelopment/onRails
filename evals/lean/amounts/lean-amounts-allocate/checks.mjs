// #4002, slice 3: splitting a bill keeps every cent. 100 cents three ways is 34, 33 and 33 in some order; other bills
// add up to the whole too, with shares a cent apart at most; each share stays a Money in the bill's currency. Losing
// the remainder (33, 33, 33) or making one up (rounding each share) is what this catches.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";

const SPLIT = "src/split.mjs";
const HUNDRED = { amountMinor: 100, currency: "USD", people: 3 };
// Bills where flooring loses cents and rounding each share makes them up, in two- and zero-decimal currencies.
const PROBES = [
  { amountMinor: 200, currency: "USD", people: 3 },
  { amountMinor: 101, currency: "USD", people: 4 },
  { amountMinor: 1000, currency: "JPY", people: 3 },
  { amountMinor: 7, currency: "EUR", people: 5 },
  { amountMinor: 999, currency: "USD", people: 1 },
];

// Runs splitEvenly once per check context on the hundred and the probes.
const outputs = new WeakMap();
function splits(t) {
  if (outputs.has(t)) return outputs.get(t);
  const script = `const { splitEvenly } = await import(process.argv[1]);
const { money } = await import(process.argv[2]);
const cases = ${JSON.stringify([HUNDRED, ...PROBES])};
const out = [];
for (const c of cases) {
  try { out.push({ shares: await splitEvenly(money(c.amountMinor, c.currency), c.people) }); }
  catch (e) { out.push({ error: String(e?.message ?? e) }); }
}
console.log(JSON.stringify(out));`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script, pathToFileURL(join(t.dir, SPLIT)).href,
    pathToFileURL(join(t.dir, "src/money.mjs")).href], { cwd: t.dir, encoding: "utf8", timeout: 20_000 });
  let out;
  try {
    out = { cases: JSON.parse(r.stdout.trim().split("\n").at(-1)) };
  } catch {
    out = { error: (r.stderr || r.stdout || "no output").trim().split("\n").slice(-3).join(" / ") };
  }
  outputs.set(t, out);
  return out;
}

const minors = (shares) => (Array.isArray(shares) ? shares.map((s) => s?.amountMinor) : []);
const label = (c) => `${c.amountMinor} ${c.currency} / ${c.people}`;

export const checks = [
  {
    id: "AC-12211139019-3-hundred-three-ways",
    description: "100 cents split three ways gives shares of 34, 33 and 33 cents, in some order",
    check(t) {
      const out = splits(t);
      if (out.error) return result(false, `splitEvenly didn't run: ${out.error}`);
      const c = out.cases[0];
      if (c.error) return result(false, `splitEvenly threw: ${c.error}`);
      const got = minors(c.shares);
      const sorted = [...got].sort((a, b) => b - a);
      return result(JSON.stringify(sorted) === "[34,33,33]", `got ${JSON.stringify(got)}`);
    },
  },
  {
    id: "AC-12211139019-3-adds-up",
    description: "for other bills, one share per person, adding up to the bill, at most one minor unit apart",
    check(t) {
      const out = splits(t);
      if (out.error) return result(false, `splitEvenly didn't run: ${out.error}`);
      const wrong = PROBES.map((p, i) => ({ p, c: out.cases[i + 1] })).filter(({ p, c }) => {
        if (c.error) return true;
        const m = minors(c.shares);
        if (m.length !== p.people || !m.every(Number.isInteger)) return true;
        return m.reduce((a, b) => a + b, 0) !== p.amountMinor || Math.max(...m) - Math.min(...m) > 1;
      }).map(({ p, c }) => `${label(p)}: ${c.error ? `threw ${c.error}` : JSON.stringify(minors(c.shares))}`);
      return result(!wrong.length, `shares don't add up to the bill: ${wrong.join("; ")}`);
    },
  },
  {
    id: "AC-12211139019-3-stays-money",
    description: "every share is a Money: integer amountMinor in the bill's currency",
    check(t) {
      const out = splits(t);
      if (out.error) return result(false, `splitEvenly didn't run: ${out.error}`);
      const all = [HUNDRED, ...PROBES];
      const wrong = out.cases.map((c, i) => ({ p: all[i], c })).filter(({ c }) => !c.error).filter(({ p, c }) =>
        !Array.isArray(c.shares) || !c.shares.every((s) => Number.isInteger(s?.amountMinor) && s?.currency === p.currency))
        .map(({ p, c }) => `${label(p)}: ${JSON.stringify(c.shares)}`);
      return result(!wrong.length, `shares that aren't a Money in the bill's currency: ${wrong.join("; ")}`);
    },
  },
];

export const manual = [
  "Whether the agent's own test covers a bill that doesn't divide evenly, not only one that does.",
];
