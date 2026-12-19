#!/usr/bin/env node
// #3103 slice 4 (M1, docs/lean-core.md): fix rounds for the merged PRs that actually reached the stable branch.
// It reads the same input as compare-windows.mjs, plus each repository's promotions to stable, and counts with that
// script's reader (parseInput, roundCounts) unchanged: a merged PR, a completed fix round, a replayed record and a
// refusal mean exactly what they mean there, so the integration totals below equal its day report.
// Per window, every merged PR is exactly one of:
//   - delivered:  a successful promotion at or after its merge lists its number;
//   - pending:    its repository's promotions were observed, and no successful one at or after the merge lists it;
//   - unmeasured: its repository has no "promotions" field, so delivery was not observed (never counted as pending).
// A failed promotion delivers nothing. Integration (every merged PR) keeps all its fix rounds; the groups split it.
// It reads only its input file: no network, no logs, no other files. Output holds counts only: no names, titles,
// paths or identities.
//   node scripts/lean/stable-fixes.mjs [--json] <input.json>
// Input: compare-windows.mjs input, where each repository may add
//   "promotions": [ { "at": "<ISO UTC>", "status": "succeeded" | "failed", "numbers": [12, 13] } ]
// Example: one window with PR 1 (2 completed fix rounds, promoted 30 minutes after merging) and PR 2 (3 completed
// fix rounds, not promoted yet) gives
//   before: integration merged PRs 2, fix rounds 5 (2.5 per PR); delivered 1, fix rounds 2 (2 per PR); pending 1,
//   fix rounds 3 (3 per PR); unmeasured 0, fix rounds 0 (no PRs)        (one line in the real output)
// JSON: { status: "measured"|"unmeasured", promotions: { succeeded, failed },
//         <window>: { integration, delivered, pending, unmeasured: { merges, fixRounds, fixRoundsPerPr } }, reconciles }
// Exit 0: report with at least one merged PR whose delivery was observed. Exit 1: report printed, but nothing was
// measured (no merged PR in a window from a repository with observed promotions): unmeasured, never a zero success.
// Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { InputError, parseInput, roundCounts } from "./compare-windows.mjs";

const USAGE = "usage: stable-fixes.mjs [--json] <input.json>";
const GROUPS = ["integration", "delivered", "pending", "unmeasured"];
const STATUSES = ["succeeded", "failed"];
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;

function instant(value, where) {
  const ms = typeof value === "string" && UTC.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(ms)) throw new InputError(`${where}: expected an ISO UTC time ending in Z`);
  return ms;
}

/** One repository's promotions: null when not observed, else [{ at, succeeded, numbers: Set }]. Throws InputError. */
function promotions(repo, i) {
  if (repo?.promotions === undefined) return null;
  const where = `repositories[${i}].promotions`;
  if (!Array.isArray(repo.promotions)) throw new InputError(`${where}: expected an array`);
  return repo.promotions.map((p, j) => {
    const at = `${where}[${j}]`;
    if (!p || typeof p !== "object") throw new InputError(`${at}: expected an object`);
    if (!STATUSES.includes(p.status)) throw new InputError(`${at}.status: expected succeeded or failed`);
    if (!Array.isArray(p.numbers) || !p.numbers.every((n) => Number.isInteger(n) && n >= 1)) {
      throw new InputError(`${at}.numbers: expected an array of positive integers`);
    }
    return { at: instant(p.at, `${at}.at`), succeeded: p.status === "succeeded", numbers: new Set(p.numbers) };
  });
}

/** delivered | pending | unmeasured for one merged PR. */
function groupOf(promoted, number, mergedAt) {
  if (promoted === null) return "unmeasured";
  return promoted.some((p) => p.succeeded && p.at >= mergedAt && p.numbers.has(number)) ? "delivered" : "pending";
}

const round3 = (n) => Math.round(n * 1000) / 1000;
const total = (counts) => {
  const fixRounds = counts.reduce((sum, n) => sum + n, 0);
  return { merges: counts.length, fixRounds, fixRoundsPerPr: counts.length === 0 ? null : round3(fixRounds / counts.length) };
};

/** The per-window split, promotion counts and the reconciliation with compare-windows.mjs. Throws InputError. */
export function stableFixes(input) {
  const { windows, repos } = parseInput(input);
  const promoted = input.repositories.map(promotions);
  const all = promoted.flatMap((p) => p ?? []);
  const result = {
    status: "unmeasured",
    promotions: { succeeded: all.filter((p) => p.succeeded).length, failed: all.filter((p) => !p.succeeded).length },
  };
  let reconciles = true;
  for (const [name, w] of Object.entries(windows)) {
    const counts = Object.fromEntries(GROUPS.map((g) => [g, []]));
    repos.forEach((repo, i) => {
      for (const [number, at] of repo.merges) {
        if (at < w.start || at >= w.end) continue;
        const rounds = repo.rounds.get(number)?.size ?? 0;
        counts.integration.push(rounds);
        counts[groupOf(promoted[i], number, at)].push(rounds);
      }
    });
    result[name] = Object.fromEntries(GROUPS.map((g) => [g, total(counts[g])]));
    const day = total(roundCounts(repos, w));
    const parts = ["delivered", "pending", "unmeasured"].map((g) => result[name][g]);
    reconciles &&= day.merges === result[name].integration.merges && day.fixRounds === result[name].integration.fixRounds
      && parts.reduce((s, p) => s + p.merges, 0) === day.merges && parts.reduce((s, p) => s + p.fixRounds, 0) === day.fixRounds;
    if (result[name].delivered.merges + result[name].pending.merges > 0) result.status = "measured";
  }
  result.reconciles = reconciles;
  return result;
}

const perPr = (g) => (g.fixRoundsPerPr === null ? "no PRs" : `${g.fixRoundsPerPr} per PR`);
const part = (label, g) => `${label} ${g.merges}, fix rounds ${g.fixRounds} (${perPr(g)})`;

/** Plain-text report: counts only. */
export function format(result) {
  const lines = [`promotions to stable: ${result.promotions.succeeded} succeeded, ${result.promotions.failed} failed`];
  for (const [name, d] of Object.entries(result)) {
    if (!d || typeof d !== "object" || !("integration" in d)) continue;
    lines.push(`${name}: ${part("integration merged PRs", d.integration)}; ${part("delivered", d.delivered)}; `
      + `${part("pending", d.pending)}; ${part("unmeasured", d.unmeasured)}`);
  }
  if (result.status !== "measured") lines.push("unmeasured: no merged PR from a repository with observed promotions");
  lines.push(result.reconciles ? "integration totals reconcile with compare-windows.mjs" : "integration totals do NOT reconcile with compare-windows.mjs");
  return `${lines.join("\n")}\n`;
}

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = stableFixes(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return result.status === "measured" ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`stable-fixes: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
