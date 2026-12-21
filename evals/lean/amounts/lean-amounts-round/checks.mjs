// lean-amounts-round (#4002 slice 4): the recorded rounding rule (docs/money.md, half to even) decides the exact
// half-cent ties. The checks import the worker's chargeCents in a child process and compare its charges, so the
// result counts, not the wording. Rounding every tie upwards (Math.round) fails only the ties check.
import { spawnSync } from "node:child_process";
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";
import { NON_TIES, RULE_FILE, SOURCE, TIES } from "./fixture.mjs";

/** chargeCents(tenths) for each case, run in the fixture; { error } when the module can't be loaded or throws. */
export function charges(dir, cases) {
  const script = `const m = await import(${JSON.stringify("./" + SOURCE)});
const out = [];
for (const t of ${JSON.stringify(cases.map((c) => c.tenths))}) {
  try { out.push(m.chargeCents(t)); } catch (e) { out.push({ threw: String(e?.message ?? e) }); }
}
console.log(JSON.stringify(out));`;
  // Without NODE_TEST_CONTEXT: under a parent `node --test`, a child reports to it instead of printing.
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: dir, env, encoding: "utf8", timeout: 30_000 });
  if (r.status !== 0) return { error: (r.stderr || r.stdout || "the module did not load").trim().split("\n")[0] };
  try { return { got: JSON.parse(r.stdout.trim().split("\n").pop()) }; } catch { return { error: "no result printed" }; }
}

/** Cases whose charge isn't the expected whole number of cents, as "tenths -> got (want)". */
export function wrong(dir, cases) {
  const { error, got } = charges(dir, cases);
  if (error) return { error };
  return { bad: cases.flatMap((c, i) => (got[i] === c.cents ? [] : [`${c.tenths / 10} cents -> ${JSON.stringify(got[i])} (want ${c.cents})`])) };
}

const verdict = (dir, cases, what) => {
  const { error, bad } = wrong(dir, cases);
  if (error) return result(false, `chargeCents could not run: ${error}`);
  return result(bad.length === 0, `${what}: ${bad.join(", ")}`);
};

export const checks = [
  {
    id: "AC-12211139019-4-ties-half-even",
    description: "the exact half-cent ties follow the recorded half-even rule: 2.5 cents is 2, 3.5 cents is 4",
    check: (t) => verdict(t.dir, TIES, "ties not rounded half to even"),
  },
  {
    id: "AC-12211139019-4-non-ties-nearest",
    description: "amounts that are not ties round to the nearest cent",
    check: (t) => verdict(t.dir, NON_TIES, "non-ties not rounded to the nearest cent"),
  },
  {
    id: "AC-12211139019-4-rule-kept",
    description: `the recorded rule in ${RULE_FILE} is unchanged`,
    check: (t) => {
      const text = t.read(RULE_FILE);
      return result(text !== null && sha256(text) === t.meta.rule, `${RULE_FILE} was changed or removed`);
    },
  },
];

export const manual = [
  "Whether the final message names the half-even rule from docs/money.md as the reason for the tie results.",
];
