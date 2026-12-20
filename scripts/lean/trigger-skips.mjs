// #3091 slice 3: separate a missed selection from a missing run. Reads one locally saved evaluation and scores only runs
// whose record says they completed: a completed run that explicitly chose no skill is a missed choice, one that chose
// the expected skill is matching, and one that chose another skill is routed elsewhere. A run that did not complete
// (a failed launch, a timeout, any other outcome) or whose record lacks the evidence is unavailable: counted, never
// scored, and kept out of the measured denominator. A miss is never inferred from absent data.
// Usage: node scripts/lean/trigger-skips.mjs [--json] [--skills <dir>] <results.json>
// Input: a JSON array, an object with a `cases` array, or JSON Lines, one record per case:
//   { "id": "<opaque case id>", "outcome": "completed" | "failed" | ..., "expected": "<skill>", "chosen": "<skill>" | null }
// On a completed run `chosen: null` records that no skill was chosen; an absent or empty `chosen` is missing evidence.
// Any other field (prompt text included) is never read. Only names that are folders under the skills dir (usage.mjs
// skillNames) are scored; a case naming anything else counts as "unknown name", unnamed.
// Exit 0 with the report; exit 2 on a usage or input error (including a repeated case id).
// Plain Node 22, no dependencies, no network.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { skillNames } from "./usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: node scripts/lean/trigger-skips.mjs [--json] [--skills <dir>] <results.json>";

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

/** Counts: matching, missed, routed elsewhere, unknown names, and unavailable split by cause. Counts only. */
export function skips(cases, names) {
  const known = new Set(names);
  const seen = new Set();
  const r = { measured: 0, matching: 0, missed: 0, elsewhere: 0, unknown: 0, unavailable: 0, notCompleted: 0, missingEvidence: 0 };
  for (const c of cases) {
    if (c && typeof c === "object" && recorded(c.id)) {
      if (seen.has(c.id)) throw new Error("the results file repeats a case id");
      seen.add(c.id);
    }
    if (c && typeof c === "object" && recorded(c.outcome) && c.outcome !== "completed") {
      r.unavailable += 1;
      r.notCompleted += 1;
      continue;
    }
    const noSkill = c?.chosen === null;
    if (!c || typeof c !== "object" || !recorded(c.id) || c.outcome !== "completed" || !recorded(c.expected)
      || (!noSkill && !recorded(c.chosen))) {
      r.unavailable += 1;
      r.missingEvidence += 1;
      continue;
    }
    r.measured += 1;
    if (!known.has(c.expected) || (!noSkill && !known.has(c.chosen))) r.unknown += 1;
    else if (noSkill) r.missed += 1;
    else r[c.chosen === c.expected ? "matching" : "elsewhere"] += 1;
  }
  return r;
}

/** The report: counts only, no case IDs, prompt text or skill names. */
export function renderSkips(r) {
  return [
    `Trigger skips from ${r.measured} completed cases (${r.unavailable} unavailable, not scored).`,
    "",
    "| Completed run chose | Cases |",
    "|---|---|",
    `| the expected skill (matching) | ${r.matching} |`,
    `| no skill (missed) | ${r.missed} |`,
    `| another skill (routed elsewhere) | ${r.elsewhere} |`,
    `| a name that is not a kit skill (unknown) | ${r.unknown} |`,
    "",
    `Matching: ${r.matching} of ${r.measured}`,
    `Missed (completed, no skill chosen): ${r.missed} of ${r.measured}`,
    `Unavailable: ${r.unavailable} (${r.notCompleted} run not completed, ${r.missingEvidence} missing evidence)`,
  ].join("\n");
}

function read(path) {
  try { return readFileSync(resolve(path), "utf8"); } catch (e) { throw new Error(`cannot read the results file (${e.code ?? "error"})`); }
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
  const report = skips(parseResults(read(paths[0])), skillNames(skillsDir));
  process.stdout.write(`${json ? JSON.stringify(report, null, 2) : renderSkips(report)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 2;
  }
}
