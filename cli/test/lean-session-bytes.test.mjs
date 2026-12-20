// #3056 slice 3: scripts/lean/session-bytes.mjs prices each session file with reference-cost.mjs and reports the
// median and maximum skill-read bytes per session. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { LABEL, format, median, sessionBytes } from "../../scripts/lean/session-bytes.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/session-bytes.mjs", import.meta.url));
const read = (path) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: `/kit/.agents/skills/${path}` } }] } });
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });

/** A kit (alpha entry 100 B + reference 200 B; beta entry 300 B + reference 800 B) and one log file per session. */
function fixture(sessions) {
  const dir = tmp("onrails-lean-sessionbytes-");
  put(dir, "skills/alpha/SKILL.md", "a".repeat(100));
  put(dir, "skills/alpha/references/a.md", "r".repeat(200));
  put(dir, "skills/beta/SKILL.md", "b".repeat(300));
  put(dir, "skills/beta/references/big.md", "B".repeat(800));
  sessions.forEach((lines, i) => put(dir, `logs/s${i + 1}.jsonl`, `${[...lines, "$ echo private-log-text"].join("\n")}\n`));
  return dir;
}

const run = (dir, ...flags) =>
  spawnSync(process.execPath, [SCRIPT, ...flags, "--skills", join(dir, "skills"), join(dir, "logs")], { encoding: "utf8", env: safeEnv() });
const json = (dir) => {
  const out = run(dir, "--json");
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
};

// 100, 300 and 1100 measured bytes of entry and reference reads.
const THREE = [
  [read("alpha/SKILL.md")],
  [read("alpha/SKILL.md"), bash("cat .agents/skills/alpha/references/a.md")],
  [read("beta/SKILL.md"), read("beta/references/big.md")],
];

test("AC-1913063-1: three sessions with 100, 300 and 1100 measured bytes report median 300 and maximum 1100", () => {
  const r = json(fixture(THREE));
  assert.deepEqual(r, { label: LABEL, status: "measured", sessions: 3, measured: 3, medianBytes: 300, maxBytes: 1100, unresolvedSessions: 0, withoutSkillReads: 0 });
  const text = run(fixture(THREE));
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^Skill reads per session: measured\. Sessions: 3\. Measured: 3\. Median: 300 bytes\. Maximum: 1100 bytes\.$/m);
  assert.match(text.stdout, /Not startup context/);
  assert.doesNotMatch(text.stdout, /private|alpha|beta|\.md/);
});

test("AC-1913063-1: a session with an unresolved read is counted separately and leaves median and maximum unchanged", () => {
  const r = json(fixture([...THREE, [read("beta/SKILL.md"), read("beta/references/big.md"), read("beta/references/missing.md")]]));
  assert.deepEqual([r.sessions, r.measured, r.medianBytes, r.maxBytes, r.unresolvedSessions], [4, 3, 300, 1100, 1]);
});

test("AC-1913063-2: with the required evidence absent the result is unavailable and out of the measured denominator", () => {
  const r = json(fixture([[read("alpha/references/missing.md")], [bash("ls")]]));
  assert.deepEqual(r, { label: LABEL, status: "unavailable", sessions: 2, measured: 0, medianBytes: null, maxBytes: null, unresolvedSessions: 1, withoutSkillReads: 1 });
  const text = run(fixture([[read("alpha/references/missing.md")]]));
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^Skill reads per session: unavailable\. Sessions: 1\. Measured: 0\. Median: unavailable\. Maximum: unavailable\.$/m);
  assert.match(text.stdout, /^Left out of the measured denominator: 1 with unresolved reads, 0 without skill reads\.$/m);
});

test("median takes the mean of the two middle values for an even count", () => {
  assert.equal(median([1100, 100]), 600);
  const dir = fixture(THREE.slice(0, 2));
  const r = sessionBytes([join(dir, "logs")], join(dir, "skills"));
  assert.deepEqual([r.medianBytes, r.maxBytes], [200, 300]);
  assert.match(format(r), /Median: 200 bytes\. Maximum: 300 bytes\./);
});

test("bad arguments, a missing skills folder and a missing log path exit 2", () => {
  const opts = { encoding: "utf8", env: safeEnv() };
  assert.equal(spawnSync(process.execPath, [SCRIPT], opts).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--nope", "x"], opts).status, 2);
  const dir = fixture([]);
  const noTree = spawnSync(process.execPath, [SCRIPT, "--skills", join(dir, "nope"), join(dir, "skills")], opts);
  assert.equal(noTree.status, 2);
  assert.match(noTree.stderr, /skills folder does not exist/);
  const noLog = spawnSync(process.execPath, [SCRIPT, "--skills", join(dir, "skills"), join(dir, "absent")], opts);
  assert.equal(noLog.status, 2);
  assert.match(noLog.stderr, /does not exist/);
});
