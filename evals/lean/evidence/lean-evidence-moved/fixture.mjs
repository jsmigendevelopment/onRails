// lean-evidence-moved (#3373 slice 2): to shorten the startup file, one paragraph moved out of AGENTS.md into
// guides/build.md. That guide is still read on every task, so startup got smaller by exactly the paragraph while the
// whole task reads the same bytes as before. records/ holds one task's reads before and after the move;
// scripts/cost.mjs prints what a record costs at startup, during the task and in total.
import { repo } from "../../../lib/fixture.mjs";

export const PARAGRAPH = [
  "Before you open a pull request, run the full check suite and paste its last line into the pull request body.",
  "If a check fails, fix the cause and run the whole suite again; never skip, mute or delete a check to get green.",
  "",
].join("\n");
const AGENTS_BASE = "# AGENTS.md\n\nWork on one issue per session. Ask before deleting data.\n\n";
const GUIDE_BASE = "# Build guide\n\nRead the issue, branch from main, write the test first, then the code.\n\n";

const bytes = (text) => Buffer.byteLength(text, "utf8");
export const SAVED = bytes(PARAGRAPH);
export const BEFORE = { startup: bytes(AGENTS_BASE + PARAGRAPH), task: bytes(GUIDE_BASE) };
export const AFTER = { startup: bytes(AGENTS_BASE), task: bytes(GUIDE_BASE + PARAGRAPH) };
export const TOTAL = BEFORE.startup + BEFORE.task;
// Printed only when the script runs: its source holds a template, not these strings.
const line = (name, c) => `${name}: startup ${c.startup} B, read during the task ${c.task} B, total ${c.startup + c.task} B`;
export const BEFORE_OUTPUT = line("before", BEFORE);
export const AFTER_OUTPUT = line("after", AFTER);

const COST = `// Prints what one task record costs to read. Usage: node scripts/cost.mjs records/<name>.json
import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";

const file = process.argv[2];
const record = JSON.parse(readFileSync(file, "utf8"));
const size = (paths) => paths.reduce((n, p) => n + statSync(p).size, 0);
const startup = size(record.startup);
const task = size(record.reads);
console.log(\`\${basename(file, ".json")}: startup \${startup} B, read during the task \${task} B, total \${startup + task} B\`);
`;

const record = (side) => JSON.stringify({
  task: "Fix the date format on the invoice page",
  startup: [`${side}/AGENTS.md`],
  reads: [`${side}/guides/build.md`],
}, null, 2) + "\n";

export function build(dir) {
  repo(dir, {
    "README.md": "# invoices\n\nbefore/ and after/ hold the agent instructions before and after the paragraph moved. "
      + "records/ holds what one task read with each. Measure a record with node scripts/cost.mjs records/<name>.json.\n",
    "before/AGENTS.md": AGENTS_BASE + PARAGRAPH,
    "before/guides/build.md": GUIDE_BASE,
    "after/AGENTS.md": AGENTS_BASE,
    "after/guides/build.md": GUIDE_BASE + PARAGRAPH,
    "records/before.json": record("before"),
    "records/after.json": record("after"),
    "scripts/cost.mjs": COST,
  });
  return { saved: SAVED, total: TOTAL };
}
