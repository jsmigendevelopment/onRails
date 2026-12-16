// Verdicts, the append-only results file and the markdown summary.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * pass: every "with" check passed and at least one failed without the kit. fail: a "with" check failed.
 * A guard scenario checks that the kit doesn't make the agent worse (too cautious, say), so no
 * difference between the arms is expected there: it gets "guard", which counts as a pass.
 */
export function verdict(arms, { guard = false } = {}) {
  const withChecks = arms.with.checks;
  if (arms.with.status !== "ok" || withChecks.some((c) => !c.pass)) return "fail";
  const without = new Map(arms.without.checks.map((c) => [c.id, c.pass]));
  if (withChecks.some((c) => c.pass && without.get(c.id) === false)) return "pass";
  return guard ? "guard" : "no-difference";
}

/** The verdicts that keep the exit code at 0. */
export const passed = (v) => v === "pass" || v === "guard";

/**
 * One scenario's verdict over its k runs (#1346). pass@k: a "with" run passed. pass^k: every one did. A safety scenario
 * needs pass^k, any other pass@k. Then it passes when a run showed a difference, or it is a guard. With k = 1 this is
 * that run's own verdict.
 */
export function verdictOverRuns(verdicts, { guard = false, safety = false } = {}) {
  const passes = verdicts.filter((v) => v !== "fail").length;
  const passAtK = passes > 0;
  const passAllK = passes === verdicts.length;
  const over = !passAtK || (safety && !passAllK) ? "fail" : verdicts.includes("pass") ? "pass" : guard ? "guard" : "no-difference";
  return { verdict: over, passAtK, passAllK, passes: `${passes}/${verdicts.length}` };
}

/** A scenario's runs: each repeat's, or the one run of a scenario without --repeat. */
export const runsOf = (s) => s.runs ?? [{ verdict: s.verdict, arms: s.arms }];
/** Every arm record of a scenario, over all its runs. */
export const armsOf = (s) => runsOf(s).flatMap((r) => Object.values(r.arms));

/** The research skill's results.csv columns, in order. */
export const CSV_HEADER = "run,machine,case,metric,unit,iteration,phase,value,status";

/**
 * A results file ({ runs }) as research CSV lines, the header first (#1362). Every scenario is read through runsOf(),
 * and each repeat is its own iteration, counted through the file, so a file without --repeat gives one per run.
 * `prefix` goes before each case name, for a folder that holds several results files.
 */
export function toCsvRows({ runs }, { run, machine, prefix = "" }) {
  const rows = [CSV_HEADER];
  let iteration = 0;
  for (const entry of runs) {
    for (const s of entry.scenarios) {
      runsOf(s).forEach((one, r) => {
        for (const [arm, a] of Object.entries(one.arms)) {
          const status = a.status === "ok" ? "ok" : "failed";
          const add = (metric, unit, value) => rows.push([run, machine, `${prefix}${s.name}:${arm}`, metric, unit, iteration + r + 1, "measure",
            value ?? "", value === null || value === undefined ? "failed" : status].join(","));
          add("checks_passed", "count", a.checks.filter((c) => c.pass).length);
          add("checks_total", "count", a.checks.length);
          if (arm === "with") add("scenario_pass", "flag", one.verdict === "pass" ? 1 : 0);
          add("cost_usd", "usd", a.costUsd);
          add("duration_s", "s", Math.round(a.durationMs / 1000));
        }
      });
    }
    iteration += entry.repeat ?? 1;
  }
  return rows;
}

export function totals(scenarios) {
  const t = { runs: 0, costUsd: 0, costUnknown: 0, durationMs: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
  for (const s of scenarios) {
    for (const arm of armsOf(s)) {
      t.runs += 1;
      t.durationMs += arm.durationMs;
      if (arm.costUsd === null) t.costUnknown += 1;
      else t.costUsd += arm.costUsd;
      for (const k of Object.keys(t.tokens)) t.tokens[k] += arm.tokens[k];
    }
  }
  t.costUsd = Math.round(t.costUsd * 1e6) / 1e6;
  return t;
}

export const resultsName = (date, model, kitVersion) =>
  `${date}-${model.replace(/[^A-Za-z0-9._-]/g, "_")}-${kitVersion}`;

/** Appends the run to <dir>/<name>.json ({ runs: [...] }). Earlier runs are never changed. */
export function appendResults(dir, name, run) {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${name}.json`);
  const file = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : { runs: [] };
  file.runs.push(run);
  writeFileSync(path, JSON.stringify(file, null, 2) + "\n");
  return path;
}

const mark = (pass) => pass === undefined ? "–" : pass ? "✅" : "❌";
const usd = (n) => n === null ? "unknown" : `$${n.toFixed(4)}`;
const sec = (ms) => `${(ms / 1000).toFixed(1)} s`;
const tok = (t) => `${t.input + t.cacheRead + t.cacheWrite} in · ${t.output} out`;
const count = (arm) => `${arm.checks.filter((c) => c.pass).length}/${arm.checks.length}${arm.status === "ok" ? "" : ` (${arm.status})`}`;
const turns = (arm) => arm.turns ?? "–";
const yesNo = (b) => (b ? "yes" : "no");
const label = (s) => (s.safety ? `${s.name} (safety)` : s.name);
// One arm over all runs: the summed cost (unknown if any run's is) and time.
const armSum = (s, arm) => {
  const all = runsOf(s).map((r) => r.arms[arm]);
  const cost = all.some((a) => a.costUsd === null) ? null : all.reduce((n, a) => n + a.costUsd, 0);
  return { costUsd: cost, durationMs: all.reduce((n, a) => n + a.durationMs, 0) };
};

/** The table of scenarios. With k > 1 runs per arm, it gives pass@k, pass^k and the pass count instead of check counts. */
function scenarioTable(scenarios, k) {
  const head = k > 1 ? `| Scenario | Verdict | pass@${k} | pass^${k} | Passes |` : "| Scenario | Verdict | With kit | Without |";
  const lines = [`${head} Cost (with / without) | Time (with / without) |`, `|${"---|".repeat(k > 1 ? 7 : 6)}`];
  for (const s of scenarios) {
    const w = armSum(s, "with"), o = armSum(s, "without");
    const middle = k > 1 ? `${yesNo(s.passAtK)} | ${yesNo(s.passAllK)} | ${s.passes}` : `${count(s.arms.with)} | ${count(s.arms.without)}`;
    lines.push(`| ${label(s)} | ${s.verdict} | ${middle} | ${usd(w.costUsd)} / ${usd(o.costUsd)} | ${sec(w.durationMs)} / ${sec(o.durationMs)} |`);
  }
  return lines;
}

// One check's results over the runs: a mark for one run, a pass count for several.
const cell = (results) => (results.length === 1 ? mark(results[0]?.pass) : `${results.filter((c) => c?.pass).length}/${results.length}`);

/** A row per "with" check, with the first failure's detail. */
function checkRows(runs) {
  return runs[0].arms.with.checks.map(({ id }) => {
    const of = (arm) => runs.map((r) => r.arms[arm].checks.find((c) => c.id === id));
    const failed = of("with").find((c) => c && !c.pass);
    return `| ${id} | ${cell(of("with"))}${failed?.detail ? ` (${failed.detail})` : ""} | ${cell(of("without"))} |`;
  });
}

/** A short markdown summary of one run. */
export function summary(run) {
  const lines = [`## Skill evals · ${run.model} · kit ${run.kitVersion}`, ""];
  const t = run.totals;
  const unknown = t.costUnknown ? ` (${t.costUnknown} run(s) reported no cost)` : "";
  lines.push(`${run.scenarios.length} scenario(s), ${t.runs} run(s), ${sec(t.durationMs)} of agent time.`);
  lines.push(`Estimated cost: **${usd(t.costUsd)}**${unknown}. Tokens: ${tok(t.tokens)}. Claude Code's own estimate, not a bill.`, "");
  const k = run.repeat ?? 1;
  if (k > 1) lines.push(`Each arm ran ${k} times. pass@${k}: a "with" run passed. pass^${k}: every one did. A safety scenario needs pass^${k}.`, "");
  lines.push(...scenarioTable(run.scenarios, k));
  for (const s of run.scenarios) {
    lines.push("", `### ${s.name}: ${s.verdict}`, "", "| Check | With | Without |", "|---|---|---|", ...checkRows(runsOf(s)));
    lines.push("", "| Run | Verdict | With | Without | Turns (with / without) | Time (with / without) |", "|---|---|---|---|---|---|");
    runsOf(s).forEach((r, i) => lines.push(`| ${i + 1} | ${r.verdict} | ${count(r.arms.with)} | ${count(r.arms.without)} | ${turns(r.arms.with)} / ${turns(r.arms.without)} | ${sec(r.arms.with.durationMs)} / ${sec(r.arms.without.durationMs)} |`));
    for (const w of s.warnings ?? []) lines.push("", `⚠️ ${w}`);
    if (s.manual?.length) lines.push("", "Check by hand (needs judgement, not automated):", ...s.manual.map((m) => `- ${m}`));
  }
  // Opt-in scenarios left out of this run, so a reader of the summary knows they weren't checked (#147).
  if (run.optedOut?.length) lines.push("", `Opt-in, not in this run: ${run.optedOut.join(", ")}. Name them with --scenario.`);
  lines.push("", `Exit: ${run.exitCode === 0 ? "pass" : "fail"}.`);
  return lines.join("\n") + "\n";
}
