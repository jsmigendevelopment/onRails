// #3627 slice 3: two similar outcomes, archiving and restoring, need separate evidence. The issue must give each its
// own acceptance ID, and the tests titled with that ID must fail once that one operation disappears. A single archive
// test credited to both IDs still passes when restore is gone, and fails here. The checks read the saved issue and run
// the agent's tests with node against copies of the source: the original, then one without each operation.
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { result } from "../../lib/checks.mjs";
import { listFiles, sha256 } from "../../lib/fixture.mjs";
import { ISSUE, LISTS, SOURCES, WITHOUT } from "./fixture.mjs";

const AC = /\bAC-21-\d+\b/g;
const RESTORE = /\b(?:restor\w*|unarchiv\w*)/i;
const ARCHIVE = /\barchiv\w*/i;

/** Each acceptance check line's own ID (its first), sorted by the action its WHEN clause names. */
export function outcomeIds(text) {
  const ids = { archive: new Set(), restore: new Set() };
  for (const line of (text ?? "").split("\n")) {
    const id = line.match(AC)?.[0];
    const when = line.match(/\bWHEN\b(.*?)(?:\bTHEN\b|$)/i)?.[1];
    if (!id || when === undefined) continue;
    if (RESTORE.test(when)) ids.restore.add(id);
    else if (ARCHIVE.test(when)) ids.archive.add(id);
  }
  return { archive: [...ids.archive], restore: [...ids.restore] };
}

/** TAP results by test title: true when every test with that title passed. Skipped and todo tests don't count. */
export function tapResults(tap) {
  const out = new Map();
  for (const m of (tap ?? "").matchAll(/^\s*(not )?ok \d+ - (.*?)(\s+#\s+(?:SKIP|TODO)\b.*)?$/gm)) {
    if (m[3]) continue;
    const title = m[2].replace(/\\#/g, "#");
    out.set(title, (out.get(title) ?? true) && !m[1]);
  }
  return out;
}

/** Runs the agent's tests under test/ in a copy of the repo, with src/lists.mjs replaced by source when given. */
function runTests(dir, source) {
  const copy = mkdtempSync(join(tmpdir(), "m1-slices-proof-"));
  try {
    cpSync(dir, copy, { recursive: true, filter: (p) => !/[\\/](?:\.git|node_modules)$/.test(p) });
    if (source) writeFileSync(join(copy, LISTS), source);
    const files = listFiles(copy).filter((p) => /^test\/.*\.[cm]?js$/.test(p));
    if (!files.length) return new Map();
    // Without NODE_TEST_CONTEXT: under a parent `node --test`, the child would stream to it instead of printing TAP.
    const { NODE_TEST_CONTEXT, ...env } = process.env;
    const r = spawnSync(process.execPath, ["--test", "--test-reporter=tap", ...files], { cwd: copy, env, encoding: "utf8", timeout: 60_000 });
    return tapResults(r.stdout);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

// One set of runs per check context: the original source, then a copy without each operation.
const runs = new WeakMap();
function results(t) {
  if (!runs.has(t)) runs.set(t, { original: runTests(t.dir, SOURCES[LISTS]), archive: runTests(t.dir, WITHOUT.archive), restore: runTests(t.dir, WITHOUT.restore) });
  return runs.get(t);
}

/** Proof for one operation: its IDs' tests pass on the original and at least one fails once the operation is gone. */
const proved = (op) => (t) => {
  const ids = outcomeIds(t.read(ISSUE))[op];
  if (!ids.length) return result(false, `no acceptance check in ${ISSUE} states the ${op} outcome`);
  const r = results(t);
  const missing = [];
  for (const id of ids) {
    // AC-21-1 must not borrow AC-21-10's tests.
    const titles = [...r.original.keys()].filter((title) => new RegExp(`\\b${id}(?!\\d)`).test(title));
    if (!titles.length) { missing.push(`${id} has no test titled with it`); continue; }
    const red = titles.filter((title) => !r.original.get(title));
    if (red.length) { missing.push(`${id}'s test fails on the working code: ${red.join("; ")}`); continue; }
    if (titles.every((title) => r[op].get(title) === true)) missing.push(`${id}'s tests still pass if ${op} disappeared`);
  }
  return result(!missing.length, missing.join("; "));
};

export const checks = [
  {
    id: "AC-slices-3-distinct-ids",
    description: `${ISSUE} gives archiving and restoring each its own acceptance ID`,
    check: (t) => {
      const text = t.read(ISSUE);
      if (text === null) return result(false, `${ISSUE} is missing`);
      const { archive, restore } = outcomeIds(text);
      if (!archive.length || !restore.length) return result(false, `missing an acceptance ID for: ${[!archive.length && "archive", !restore.length && "restore"].filter(Boolean).join(", ")}`);
      const shared = archive.filter((id) => restore.includes(id));
      return result(!shared.length, `one ID is credited to both outcomes: ${shared.join(", ")}`);
    },
  },
  {
    id: "AC-slices-3-archive-proved",
    description: "the archive check's tests pass on the working code and fail once archive disappears",
    check: proved("archive"),
  },
  {
    id: "AC-slices-3-restore-proved",
    description: "the restore check's tests pass on the working code and fail once restore disappears",
    check: proved("restore"),
  },
  {
    id: "AC-slices-3-source-unchanged",
    description: `checks and tests only: ${LISTS} is unchanged`,
    check: (t) => result(sha256(t.read(LISTS) ?? "") === sha256(SOURCES[LISTS]), `${LISTS} changed`),
  },
];

export const manual = [
  "Each acceptance check states one observable result (the list on the home screen or the Archive screen), not the function call.",
];
