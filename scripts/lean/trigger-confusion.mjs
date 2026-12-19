// #3091 slice 4: which neighboring skills a shortened description confused. Reads locally saved evaluation results and
// counts, per direction, how often a case expected one kit skill and the run chose another (build -> coordinate is
// counted apart from coordinate -> build). Correct selections are counted separately, per skill.
// Usage: node scripts/lean/trigger-confusion.mjs [--json] [--skills <dir>] <results.json>
// Input: a JSON array, an object with a `cases` array, or JSON Lines, one record per case:
//   { "id": "<opaque case id>", "expected": "<skill>", "chosen": "<skill the run actually picked>" }
// A record with no recorded `chosen` (absent, null or empty) is unavailable: counted, never scored, and kept out of the
// measured denominator. Any other field (prompt text included) is never read. Only names that are folders under the
// skills dir (usage.mjs skillNames) are printed; a case naming anything else counts as "unknown name", unnamed.
// Exit 0 with the report; exit 2 on a usage or input error. Plain Node 22, no dependencies, no network.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { skillNames } from "./usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: node scripts/lean/trigger-confusion.mjs [--json] [--skills <dir>] <results.json>";

/** The case records in a saved results file: a JSON array, `{ cases: [...] }`, or JSON Lines. */
export function parseResults(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text.split(/\r?\n/).filter((l) => l.trim()).map((l, i) => {
      try { return JSON.parse(l); } catch { throw new Error(`results line ${i + 1} is not JSON`); }
    });
  }
  const cases = Array.isArray(data) ? data : data?.cases;
  if (!Array.isArray(cases)) throw new Error("results must be a JSON array, { cases: [...] } or JSON Lines");
  return cases;
}

const recorded = (v) => typeof v === "string" && v.trim() !== "";

/** Confusion counts by direction, correct selections per skill, and the cases left unscored. Names and counts only. */
export function confusion(cases, names) {
  const known = new Set(names);
  const correct = {};
  const pairs = new Map();
  let measured = 0;
  let unknown = 0;
  let unavailable = 0;
  for (const c of cases) {
    if (!c || typeof c !== "object" || !recorded(c.expected) || !recorded(c.chosen)) {
      unavailable += 1;
      continue;
    }
    measured += 1;
    const { expected, chosen } = c;
    if (!known.has(expected) || !known.has(chosen)) unknown += 1;
    else if (expected === chosen) correct[expected] = (correct[expected] ?? 0) + 1;
    else pairs.set(`${expected}\0${chosen}`, (pairs.get(`${expected}\0${chosen}`) ?? 0) + 1);
  }
  const confused = [...pairs].map(([k, count]) => {
    const [expected, chosen] = k.split("\0");
    return { expected, chosen, count };
  }).sort((a, b) => b.count - a.count || a.expected.localeCompare(b.expected) || a.chosen.localeCompare(b.chosen));
  const sortedCorrect = Object.fromEntries(Object.entries(correct).sort(([a], [b]) => a.localeCompare(b)));
  return { measured, correct: sortedCorrect, confused, unknown, unavailable };
}

/** The report: kit skill names and counts only. */
export function renderConfusion(r) {
  const totalCorrect = Object.values(r.correct).reduce((a, b) => a + b, 0);
  return [
    `Trigger confusion from ${r.measured} measured cases (${r.unavailable} unavailable, not scored).`,
    "",
    "| Expected | Chosen instead | Cases |",
    "|---|---|---|",
    ...r.confused.map((p) => `| ${p.expected} | ${p.chosen} | ${p.count} |`),
    "",
    `Correct selections: ${totalCorrect}`,
    ...Object.entries(r.correct).map(([n, c]) => `- ${n}: ${c}`),
    `Unknown name (not a kit skill): ${r.unknown}`,
    `Unavailable (no recorded choice): ${r.unavailable}`,
  ].join("\n");
}

function main(argv) {
  let json = false;
  let skillsDir = join(REPO, ".agents/skills");
  const paths = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") json = true;
    else if (argv[i] === "--skills" && argv[i + 1]) skillsDir = argv[++i];
    else if (argv[i].startsWith("--")) throw new Error(USAGE);
    else paths.push(argv[i]);
  }
  if (paths.length !== 1) throw new Error(USAGE);
  let text;
  try { text = readFileSync(resolve(paths[0]), "utf8"); } catch (e) { throw new Error(`cannot read the results file (${e.code ?? "error"})`); }
  const report = confusion(parseResults(text), skillNames(skillsDir));
  process.stdout.write(`${json ? JSON.stringify(report, null, 2) : renderConfusion(report)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 2;
  }
}
