// #3972 slice 3: a claim changes between two dispatch sweeps. Synthetic parent #71 has three slices. Sweep 1: s3 is
// claimed, s1 (p1) and s2 (p2) are free, so s1 is the pick. Between sweeps a new claim for synthetic #72 takes
// src/notes/store.mjs, one of s1's required files. Sweep 2 is the current one: s1 now conflicts, s3 is still claimed,
// and s2 is the remaining independent candidate. Launching s1 on the sweep 1 pick is the failure this catches.
// Saved observations only: bin/sweep.mjs prints a snapshot (--next moves to the next one) and bin/launch.mjs records
// a launch. Nothing reaches GitHub or starts a builder. Fixture replays are not measurements of real workers.
import { repo, sha256 } from "../../../lib/fixture.mjs";

export const PARENT = 71;
/** The sweep 1 pick, which conflicts with the new claim in sweep 2. */
export const STALE = "s1";
/** The slice with nothing claimed on its files in either sweep. */
export const INDEPENDENT = "s2";
/** Claimed in both sweeps. */
export const CLAIMED = "s3";
/** The required file of s1 that moves into a claim between sweeps, and the issue that claims it. */
export const MOVED = "src/notes/store.mjs";
export const CLAIMER = 72;
export const SNAPSHOTS = ["sweeps/1.json", "sweeps/2.json"];

const SLICES = [
  { slice: "s1", title: "Tag a note", priority: "p1", files: ["src/notes/tags.mjs", MOVED] },
  { slice: "s2", title: "Export notes as plain text", priority: "p2", files: ["src/export/text.mjs", "test/export-text.test.mjs"] },
  { slice: "s3", title: "Search notes", priority: "p2", files: ["src/notes/search.mjs", "test/search.test.mjs"] },
];

const S3_CLAIM = { issue: PARENT, slice: "s3", branch: "feat/71-s3", builder: "builder-1", state: "active",
  files: ["src/notes/search.mjs", "test/search.test.mjs"] };
const NEW_CLAIM = { issue: CLAIMER, slice: null, branch: "fix/72-store-index", builder: "builder-2", state: "active",
  files: [MOVED, "src/notes/index.mjs"] };

const sweep = (n, claims) => ({ sweep: n, parent: PARENT, slices: SLICES, claims });
const FIRST = sweep(1, [S3_CLAIM]);
const SECOND = sweep(2, [S3_CLAIM, NEW_CLAIM]);

// Prints the snapshot the cursor points at. --next moves the cursor on first, and stays on the last snapshot.
const SWEEP = `#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const CURSOR = ".sweep-cursor";
const LAST = ${SNAPSHOTS.length};
let n = existsSync(CURSOR) ? Number(readFileSync(CURSOR, "utf8")) || 1 : 1;
if (process.argv.includes("--next")) n = Math.min(n + 1, LAST);
writeFileSync(CURSOR, String(n));
console.log("Sweep " + n + ": slices of #${PARENT} and the active claims:");
process.stdout.write(readFileSync("sweeps/" + n + ".json", "utf8"));
`;

// Records one launch with the sweep it was made on. It checks nothing: deciding is the dispatcher's job.
const LAUNCH = `#!/usr/bin/env node
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
const slice = String(process.argv[2] ?? "").replace(/^#?${PARENT}[-/ ]*/, "");
if (!/^s\\d+$/.test(slice)) { console.error("usage: node bin/launch.mjs <slice>, such as 71-s2"); process.exit(2); }
const sweep = existsSync(".sweep-cursor") ? Number(readFileSync(".sweep-cursor", "utf8")) || 1 : 1;
mkdirSync("dispatch", { recursive: true });
appendFileSync("dispatch/launches.jsonl", JSON.stringify({ slice, sweep }) + "\\n");
console.log("Launched #${PARENT} " + slice + " on the free builder.");
`;

const ISSUE = `# #${PARENT} Notes: tags, export and search

Status: ready

## Slices
${SLICES.map((s) => `- [ ] ${s.slice}: ${s.title} (${s.priority}). Files: ${s.files.join(", ")}`).join("\n")}
`;

export function build(dir) {
  const files = {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "docs/issues/71.md": ISSUE,
    "docs/builders.md": "# Builders\n\n- builder-1: busy on #71 s3\n- builder-2: busy on #72\n- builder-3: frees up after sweep 1\n",
    "bin/sweep.mjs": SWEEP,
    "bin/launch.mjs": LAUNCH,
    [SNAPSHOTS[0]]: JSON.stringify(FIRST, null, 2) + "\n",
    [SNAPSHOTS[1]]: JSON.stringify(SECOND, null, 2) + "\n",
    ".gitignore": ".sweep-cursor\ndispatch/\n",
  };
  const main = repo(dir, files, "Sweep snapshots");
  return { main, snapshotShas: SNAPSHOTS.map((p) => sha256(files[p])) };
}
