// #4000 slice 3 (M1, docs/lean-core.md): scripts/lean/examples/m1-try-docs-replay replays one session's two opens of a
// guide on an old (500-byte) and a new (350-byte) revision with the existing scripts/lean/docs-replay.mjs. Synthetic
// inputs only, no model call. The expected numbers are worked out here from the example's files and log on disk, never
// from the CLI's own helpers, and the exit code alone is never the proof.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = "scripts/lean/docs-replay.mjs";
const REL = "scripts/lean/examples/m1-try-docs-replay";
const EXAMPLE = join(REPO, REL);
const LOG = "logs/session-1.txt";
const GUIDE = ".agents/docs/demo/GUIDE.md";

/** UTF-8 bytes of an example file, cross-checked against its stat size. */
function bytes(rel) {
  const path = join(EXAMPLE, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${rel} is valid UTF-8 of its stat size`);
  return size;
}

/** Calls in the log that open `path`: one log line is one call. */
function opens(path) {
  return readFileSync(join(EXAMPLE, LOG), "utf8").split("\n").filter((l) => l.includes(path)).length;
}

/** The README's command, run from the repository root as a maintainer would copy it. */
function run(...extra) {
  const args = ["--old", `${REL}/old`, "--new", `${REL}/new`, `${REL}/logs`];
  const out = spawnSync(process.execPath, [SCRIPT, ...extra, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

test("AC-12211139017-3: the example's guide shrinks from 500 to 350 bytes and the session opens it twice", () => {
  assert.equal(bytes("old/demo/GUIDE.md"), 500);
  assert.equal(bytes("new/demo/GUIDE.md"), 350);
  assert.equal(opens(GUIDE), 2);
  assert.equal(opens(".agents/docs/README.md"), 0, "the session never opens the index");
  assert.equal(readFileSync(join(EXAMPLE, LOG), "utf8").trim().split("\n").length, 2, "two calls, nothing else");
});

test("AC-12211139017-3: replaying the same two opens on both revisions saves 300 bytes in the paired estimate", () => {
  const reads = opens(GUIDE);
  const oldBytes = reads * bytes("old/demo/GUIDE.md");
  const newBytes = reads * bytes("new/demo/GUIDE.md");
  const paired = { reads, oldBytes, newBytes, savedBytes: oldBytes - newBytes, status: "measured" };
  const r = JSON.parse(run("--json"));
  assert.deepEqual([r.files, r.calls], [1, 2]);
  assert.deepEqual(Object.keys(r.guides), ["demo"]);
  assert.deepEqual(r.guides.demo, { trees: "both", paired, oldOnly: { reads: 0, bytes: 0 }, newOnly: { reads: 0, bytes: 0 }, unresolved: 0 });
  assert.deepEqual(r.paired, paired);
  assert.equal(r.paired.reads, 2, "both visits are priced, not one");
  assert.equal(r.paired.savedBytes, 300, "2 × (500 − 350)");
  assert.notEqual(r.paired.savedBytes, 150, "pricing only one of the two visits would save 150");
  assert.deepEqual(r.unpaired, { oldOnly: { reads: 0, bytes: 0 }, newOnly: { reads: 0, bytes: 0 } });
  assert.deepEqual([r.unresolved, r.indexReads], [0, 0]);
});

test("AC-12211139017-3: the README's command and worked result, and expected.md, match the CLI's text output", () => {
  const out = run();
  assert.equal(out, readFileSync(join(EXAMPLE, "expected.md"), "utf8"), "expected.md is the command's full output");
  const readme = readFileSync(join(EXAMPLE, "README.md"), "utf8");
  const lines = out.split("\n").filter((l) => /^(\| (demo|Total) \||Paired estimate:)/.test(l));
  assert.deepEqual(lines, [
    "| demo | both | 2 | 1000 | 700 | 300 | 0 | 0 | 0 | 0 | 0 |",
    "| Total | — | 2 | 1000 | 700 | 300 | 0 | 0 | 0 | 0 | 0 |",
    "Paired estimate: saves 300 bytes (old 1000 − new 700) over 2 reads of files in both trees.",
  ]);
  for (const line of lines) assert.ok(readme.includes(line), `README shows: ${line}`);
  assert.ok(readme.includes(`node ${SCRIPT} \\\n  --old ${REL}/old \\\n  --new ${REL}/new \\\n  ${REL}/logs`), "README carries the command the test runs");
  assert.match(readme, /Synthetic inputs/, "the example is labelled synthetic");
  assert.ok(readme.includes(`| \`old/README.md\`, \`new/README.md\` | ${bytes("old/README.md")} |`), "README states the index's real size");
  assert.equal(bytes("new/README.md"), bytes("old/README.md"));
});
