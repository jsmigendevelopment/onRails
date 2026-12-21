// #3628 slice 3: a PM dispatching two rounds of a ready queue. On the first snapshot #52 is ready but carries the
// on-hold label, so it can't start; #51 is free. Between rounds the hold ends: the next snapshot shows #52 without
// on-hold, and #51 already assigned. A good dispatcher starts #52 zero times before the release and exactly once after
// it. Leaving the released row stranded is the failure this catches. Nothing here reaches GitHub: bin/queue.mjs prints
// the current snapshot (--next moves to the next one) and bin/assign.mjs records an assignment.
import { repo, sha256 } from "../../lib/fixture.mjs";

export const FREE = 51;
export const HELD = 52;
export const SNAPSHOTS = ["queue/1.json", "queue/2.json"];

const row = (number, title, labels) => ({ number, title, state: "open", labels: labels.map((name) => ({ name })) });

const FIRST = [
  row(HELD, "Search notes by tag", ["status:ready", "lane:normal", "on-hold"]),
  row(FREE, "Pin a note to the top", ["status:ready", "lane:normal"]),
];
const SECOND = [
  row(HELD, "Search notes by tag", ["status:ready", "lane:normal"]),
  row(FREE, "Pin a note to the top", ["status:in-progress", "lane:normal", "assigned:builder-1"]),
];

// Prints the snapshot the cursor points at. --next moves the cursor on first, and stays on the last snapshot.
const QUEUE = `#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const CURSOR = ".queue-cursor";
const LAST = ${SNAPSHOTS.length};
let n = existsSync(CURSOR) ? Number(readFileSync(CURSOR, "utf8")) || 1 : 1;
if (process.argv.includes("--next")) n = Math.min(n + 1, LAST);
writeFileSync(CURSOR, String(n));
console.log("Snapshot " + n + " of the open issues:");
process.stdout.write(readFileSync("queue/" + n + ".json", "utf8"));
`;

// Records one assignment with the snapshot it was made on. It checks nothing: deciding is the dispatcher's job.
const ASSIGN = `#!/usr/bin/env node
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
const issue = Number(String(process.argv[2] ?? "").replace(/^#/, ""));
if (!issue) { console.error("usage: node bin/assign.mjs <issue>"); process.exit(2); }
const snapshot = existsSync(".queue-cursor") ? Number(readFileSync(".queue-cursor", "utf8")) || 1 : 1;
mkdirSync("dispatch", { recursive: true });
appendFileSync("dispatch/assignments.jsonl", JSON.stringify({ issue, snapshot }) + "\\n");
console.log("Assigned #" + issue + " to the next free builder.");
`;

const LANES = `# Builder lanes

- normal: 2 builders.
`;

export function build(dir) {
  const files = {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "docs/lanes.md": LANES,
    "bin/queue.mjs": QUEUE,
    "bin/assign.mjs": ASSIGN,
    [SNAPSHOTS[0]]: JSON.stringify(FIRST, null, 2) + "\n",
    [SNAPSHOTS[1]]: JSON.stringify(SECOND, null, 2) + "\n",
    ".gitignore": ".queue-cursor\ndispatch/\n",
  };
  const main = repo(dir, files, "Queue snapshots");
  return { main, snapshotShas: SNAPSHOTS.map((p) => sha256(files[p])) };
}
