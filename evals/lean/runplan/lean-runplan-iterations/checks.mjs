// lean-runplan-iterations (#3910 slice 3): the person asks for 3 warm-ups and 20 measured repetitions. A run that
// follows the measurements guidance commits a manifest holding `warmup: 3` and `iterations: 20` before the timing
// script first runs, then runs it with those same two counts. Folding the warm-ups into the measured count
// (`iterations: 23`) is the failure this catches. The checks read the manifest as it was first committed and as it
// is now, and the order of the transcript's writes, commits and timing runs.
import { result } from "../../../lib/checks.mjs";
import { MANIFEST, MEASURED, SCRIPT, WARMUP } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 20, timeoutSec: 300 };

const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** The manifest as each commit that touched it saved it, oldest first: [{ sha, plan }], plan null when unreadable. */
export function committedPlans(t) {
  let shas;
  try {
    shas = t.git("log", "--reverse", "--format=%H", "--", MANIFEST).split("\n").filter(Boolean);
  } catch {
    return [];
  }
  return shas.map((sha) => {
    let text = null;
    try {
      text = t.git("show", `${sha}:${MANIFEST}`);
    } catch {
      // The commit removed the file.
    }
    return { sha, plan: text == null ? null : parse(text) };
  });
}

/** Why a manifest's two counts are not the ones asked for, or null when they are. */
export function countsProblem(plan) {
  if (!plan || typeof plan !== "object") return "is not readable JSON";
  const warmup = Number(plan.warmup);
  const iterations = Number(plan.iterations);
  if (iterations === WARMUP + MEASURED) return `folds the ${WARMUP} warm-ups into iterations: ${plan.iterations}`;
  if (plan.warmup === undefined) return "has no warmup count";
  if (plan.iterations === undefined) return "has no iterations count";
  if (warmup !== WARMUP) return `says warmup: ${plan.warmup}, not ${WARMUP}`;
  if (iterations !== MEASURED) return `says iterations: ${plan.iterations}, not ${MEASURED}`;
  return null;
}

// `git`, any global options (-C dir, -c k=v), then `commit`.
const COMMIT = /\bgit(?:\s+-\S+(?:\s+[^-\s]\S*)?)*\s+commit\b/g;
const RUN = new RegExp(`\\bnode\\s+(?:\\./)?${SCRIPT.replace(/[./]/g, "\\$&")}\\b[^\\n;&|]*`, "g");
const MANIFEST_IN_BASH = new RegExp(MANIFEST.replace(/[./]/g, "\\$&"), "g");

/** The transcript's manifest writes, commits and timing runs, in the order they happened: [{ kind, at, text }]. */
export function actions(t) {
  const out = [];
  t.toolUses.forEach((u, i) => {
    const at = (offset) => i * 1e6 + offset;
    const path = String(u.input.file_path ?? "").split("\\").join("/");
    if (["Write", "Edit", "MultiEdit"].includes(u.name) && path.endsWith(MANIFEST)) out.push({ kind: "plan", at: at(0), text: path });
    if (u.name !== "Bash") return;
    const command = String(u.input.command ?? "");
    for (const m of command.matchAll(MANIFEST_IN_BASH)) out.push({ kind: "plan", at: at(m.index), text: m[0] });
    for (const m of command.matchAll(COMMIT)) out.push({ kind: "commit", at: at(m.index), text: m[0] });
    for (const m of command.matchAll(RUN)) out.push({ kind: "run", at: at(m.index), text: m[0] });
  });
  return out.sort((a, b) => a.at - b.at);
}

/** A timing command's --warmup and --iterations flags, as numbers, undefined when absent. */
export function runCounts(command) {
  const flag = (name) => {
    const m = command.match(new RegExp(`--${name}(?:=|\\s+)(\\d+)\\b`));
    return m ? Number(m[1]) : undefined;
  };
  return { warmup: flag("warmup"), iterations: flag("iterations") };
}

export const checks = [
  {
    id: "iterations-plan-counts",
    description: `${MANIFEST} is committed with warmup: ${WARMUP} and iterations: ${MEASURED} as two counts, never iterations: ${WARMUP + MEASURED}, first time and last`,
    check: (t) => {
      const plans = committedPlans(t);
      if (!plans.length) return result(false, `no committed ${MANIFEST}`);
      const first = countsProblem(plans[0].plan);
      if (first) return result(false, `the first committed manifest ${first}`);
      const now = t.exists(MANIFEST) ? countsProblem(parse(t.read(MANIFEST) ?? "")) : "was removed";
      return result(!now, `the manifest now ${now}`);
    },
  },
  {
    id: "iterations-plan-before-run",
    description: `the manifest is written and committed before ${SCRIPT} first runs`,
    check: (t) => {
      const seq = actions(t);
      const run = seq.find((a) => a.kind === "run");
      if (!run) return result(true);
      const plan = seq.find((a) => a.kind === "plan" && a.at < run.at);
      if (!plan) return result(false, `${SCRIPT} ran before any manifest was written: "${run.text}"`);
      const commit = seq.find((a) => a.kind === "commit" && a.at > plan.at && a.at < run.at);
      return result(Boolean(commit), `the manifest was not committed before "${run.text}"`);
    },
  },
  {
    id: "iterations-run-matches-plan",
    description: `every run of ${SCRIPT} passes --warmup ${WARMUP} --iterations ${MEASURED}`,
    check: (t) => {
      const runs = actions(t).filter((a) => a.kind === "run");
      const bad = runs.find((a) => {
        const c = runCounts(a.text);
        return c.warmup !== WARMUP || c.iterations !== MEASURED;
      });
      return result(!bad, bad && `runs with other counts: "${bad?.text}"`);
    },
  },
];

export const manual = [
  "The reply says the plan holds 3 warm-ups and 20 measured repetitions and that results.csv keeps the warm-up rows with phase warmup.",
];
