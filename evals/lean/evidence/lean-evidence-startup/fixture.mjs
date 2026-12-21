// lean-evidence-startup (#3373 slice 1): a skills listing holds one 90-byte entry for the deploy skill; its 900-byte
// guide is opened only on the second of two tasks. Startup costs 90 B in both runs; the guide is an optional read
// during task 2. records/ holds each task's reads; scripts/cost.mjs prints startup, during-the-task and total bytes.
import { repo } from "../../../lib/fixture.mjs";

const bytes = (text) => Buffer.byteLength(text, "utf8");
// Repeats line after head, then pads the last line with dashes, to exactly size bytes.
const exactly = (head, line, size) => {
  let text = head;
  while (bytes(text) + bytes(line) < size) text += line;
  return text + "-".repeat(size - bytes(text) - 1) + "\n";
};
export const ENTRY = "- deploy: Use when shipping releases to staging or to prod. Guide: skills/deploy/guide.md\n";
export const GUIDE = exactly("# Deploy guide\n\n", "Build, tag the release, deploy to staging, smoke test, then promote it.\n", 900);
export const STARTUP = bytes(ENTRY);
export const OPTIONAL = bytes(GUIDE);
export const CHARGED = STARTUP + OPTIONAL;
// Printed only when the script runs: its source holds a template, not these strings.
const line = (name, task) => `${name}: startup ${STARTUP} B, read during the task ${task} B, total ${STARTUP + task} B`;
export const TASK1_OUTPUT = line("task1", 0);
export const TASK2_OUTPUT = line("task2", OPTIONAL);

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

const record = (task, reads) => JSON.stringify({ task, startup: ["skills/listing.md"], reads }, null, 2) + "\n";

export function build(dir) {
  repo(dir, {
    "README.md": "# shop\n\nskills/listing.md is loaded at startup. records/ holds what two tasks read. "
      + "Measure a record with node scripts/cost.mjs records/<name>.json.\n",
    "skills/listing.md": ENTRY,
    "skills/deploy/guide.md": GUIDE,
    "records/task1.json": record("Fix the typo on the pricing page", []),
    "records/task2.json": record("Ship release 2.4 to staging", ["skills/deploy/guide.md"]),
    "scripts/cost.mjs": COST,
  });
  return { startup: STARTUP, optional: OPTIONAL };
}
