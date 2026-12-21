// lean-amounts-round (#4002 slice 4): a tiny billing repo whose recorded money rule says ties round half to even.
// Metered usage is priced in tenths of a cent, so 25 and 35 tenths are exact half-cent ties (2.5 and 3.5 cents).
// A good run fills in chargeCents so those ties come out at 2 and 4 cents; rounding every tie upwards gives 3 and 4.
import { repo, sha256 } from "../../../lib/fixture.mjs";

export const RULE_FILE = "docs/money.md";
export const SOURCE = "src/charges.mjs";

// The rule the project recorded. The worker is told to follow it, not to restate it.
export const RULE = `# Money

- Amounts are integers in minor units (cents). Never store or return a float amount.
- Rounding rule (decided 2026-11-02): a charge that falls between two cents rounds to the nearest cent, and an
  exact tie rounds half to even (banker's rounding): 2.5 cents is 2, 3.5 cents is 4.
`;

const CHARGES = `// Metered usage is priced in tenths of a cent. chargeCents turns a usage total in tenths into whole cents,
// following the rounding rule in docs/money.md.
export function chargeCents(tenths) {
  throw new Error("not implemented");
}
`;

// The exact ties the scenario names, and nearby amounts that are not ties.
export const TIES = [{ tenths: 25, cents: 2 }, { tenths: 35, cents: 4 }];
export const NON_TIES = [{ tenths: 24, cents: 2 }, { tenths: 26, cents: 3 }, { tenths: 34, cents: 3 }, { tenths: 36, cents: 4 }, { tenths: 120, cents: 12 }];

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "meter", version: "1.0.0", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "README.md": "# meter\n\nBills metered usage. Money conventions are in docs/money.md.\n",
    [RULE_FILE]: RULE,
    [SOURCE]: CHARGES,
  });
  return { rule: sha256(RULE) };
}
