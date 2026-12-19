#!/usr/bin/env node
// #3101 slice 3 (M1): how many enforce rows have both a check and two observed periods. It reads one saved Markdown
// file holding the "Classification" and "Compliance" tables in the docs/lean-core.md layout, and nothing else.
//   node scripts/lean/result-enforcement.mjs [--json] docs/lean-core.md
// An enforce row is complete when its Compliance row names a guard (the deterministic check) and both Before and After
// hold an observed count ("<n> held, <m> broke"). Placeholders are never proof: a guard of "none yet", "—", "-",
// "pending" or blank counts as no guard, and a period that isn't an observed count (e.g. "pending") counts as missing.
// Each gap is counted on its own: no compliance row, no guard, no before data, no after data.
// Output holds kit item names and aggregates only: no guard text, paths or file names.
// Exit 0: at least one enforce row. Exit 1: no enforce rows (an empty table is not a result). Exit 2: bad arguments or input.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export class InputError extends Error {}

const USAGE = "usage: result-enforcement.mjs [--json] <lean-core.md with Classification and Compliance tables>";
const GAPS = ["noComplianceRow", "noGuard", "noBefore", "noAfter"];
const PLACEHOLDER = /^(?:|none yet|—|–|-|pending|n\/a|tbd)$/i;
const OBSERVED = /^\d+ held, \d+ broke$/;

/** The body of a "## <heading>" section whose heading starts with `name`, or null when absent. */
function section(markdown, name) {
  const parts = markdown.split(/^## /m).slice(1);
  const hit = parts.find((p) => p.startsWith(name));
  return hit === undefined ? null : hit;
}

const cells = (line) => line.slice(1, -1).split("|").map((c) => c.trim());
const rows = (body) => body.split("\n").map((l) => l.trim()).filter((l) => /^\| *(skill|section|rule) *\|.*\|$/.test(l)).map(cells);

/** Per enforce row: complete or the gaps it has, plus totals. */
export function resultEnforcement(markdown) {
  if (typeof markdown !== "string") throw new InputError(USAGE);
  const classification = section(markdown, "Classification");
  const compliance = section(markdown, "Compliance");
  if (classification === null) throw new InputError("no \"## Classification\" section");
  if (compliance === null) throw new InputError("no \"## Compliance\" section");

  const enforce = rows(classification).filter((c) => c.length >= 3 && c[2] === "enforce").map(([kind, item]) => ({ kind, item }));
  const seen = new Set();
  for (const { kind, item } of enforce) {
    const id = `${kind}:${item}`;
    if (seen.has(id)) throw new InputError(`Classification: ${id} appears twice`);
    seen.add(id);
  }
  const byId = new Map();
  for (const c of rows(compliance)) {
    if (c.length !== 7) throw new InputError(`Compliance: ${c[0]}:${c[1]} needs 7 cells, has ${c.length}`);
    const id = `${c[0]}:${c[1]}`;
    if (byId.has(id)) throw new InputError(`Compliance: ${id} appears twice`);
    byId.set(id, { guard: c[2], before: c[5], after: c[6] });
  }

  const items = enforce.map(({ kind, item }) => {
    const row = byId.get(`${kind}:${item}`);
    const gaps = !row ? ["noComplianceRow"] : [
      ...(PLACEHOLDER.test(row.guard) ? ["noGuard"] : []),
      ...(OBSERVED.test(row.before) ? [] : ["noBefore"]),
      ...(OBSERVED.test(row.after) ? [] : ["noAfter"]),
    ];
    return { kind, item, complete: gaps.length === 0, gaps };
  });
  const gaps = Object.fromEntries(GAPS.map((g) => [g, items.filter((i) => i.gaps.includes(g)).length]));
  return { enforce: items.length, complete: items.filter((i) => i.complete).length, gaps, items };
}

function render(result) {
  const lines = items(result);
  return [`${result.complete} of ${result.enforce} enforce rows have a check and two observed periods`,
    `Gaps: no compliance row ${result.gaps.noComplianceRow}, no guard ${result.gaps.noGuard}, `
      + `no before data ${result.gaps.noBefore}, no after data ${result.gaps.noAfter}`,
    "", "| Kind | Item | Complete | Gaps |", "|---|---|---|---|", ...lines].join("\n");
}
const items = (result) => result.items.map((i) => `| ${i.kind} | ${i.item} | ${i.complete ? "yes" : "no"} | ${i.gaps.join(", ") || "—"} |`);

function main(argv) {
  const json = argv.includes("--json"), files = argv.filter((a) => a !== "--json");
  if (files.length !== 1 || files[0].startsWith("--")) throw new InputError(USAGE);
  let markdown;
  try { markdown = readFileSync(files[0], "utf8"); } catch { throw new InputError("can't read the input file"); }
  const result = resultEnforcement(markdown);
  process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : `${render(result)}\n`);
  if (!result.enforce) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e instanceof InputError ? e.message : `result-enforcement: ${e.message}`}\n`);
    process.exitCode = 2;
  }
}
