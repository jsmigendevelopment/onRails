// #2059: evidence.mjs verify on a record with one artifact under catch-up merges of main in a row, in a big tree. #2057
// kept one whole-tree list and one history map per catch-up level, so memory grew with files × levels: about 516 MB
// here, where main d9c5d35 used 57 MB. The history is built with `git fast-import`, so the fixture costs seconds. A
// preload hook writes verify's peak resident memory (maxRSS) to a file when it exits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { git } from "./pr-rules-fakes.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/evidence.mjs", import.meta.url));
const FILES = 30000;
const LEVELS = 60;
const CLAIM = "node -e 0";
const ARTIFACT = "a\n";
const GIT_ENV = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

const data = (text) => `data ${Buffer.byteLength(text)}\n${text}\n`;
const when = (i) => `committer t <t@example.com> ${1796083200 + i * 60} +0000\n`;

function fastImport(dir, stream) {
  const r = spawnSync("git", ["fast-import", "--quiet"], { cwd: dir, input: stream, encoding: "utf8", env: safeEnv(GIT_ENV) });
  assert.equal(r.status, 0, r.stderr);
}

/** Main's first commit: FILES files that share one blob, src/m.js and src/a.js. feat forks from it and adds src/f.js. */
function base(dir) {
  let stream = `blob\nmark :1\n${data("same\n")}`;
  stream += `commit refs/heads/main\nmark :2\n${when(0)}${data("main 0")}`;
  for (let i = 0; i < FILES; i++) stream += `M 100644 :1 big/d${Math.floor(i / 1000)}/f${i}.txt\n`;
  stream += `M 100644 inline src/m.js\n${data("0\n")}M 100644 inline src/a.js\n${data(ARTIFACT)}`;
  stream += `commit refs/heads/feat\nmark :3\n${when(1)}${data("feature")}from :2\nM 100644 inline src/f.js\n${data("feature\n")}`;
  fastImport(dir, stream);
}

/** feat's record for CLAIM at its first commit, with src/a.js as its artifact, then LEVELS rounds of: main changes
 * src/m.js, and feat merges main cleanly (the merge's tree is git's merge of its parents). */
function catchUps(dir, main0, feat0) {
  const record = { v: 1, issue: 2059, command: CLAIM, exit_code: 0, seconds: 1, sha: feat0, artifacts: { "src/a.js": createHash("sha256").update(ARTIFACT).digest("hex") }, at: "2026-12-01T00:00:00.000Z", tool: "evidence.mjs 1" };
  let stream = `commit refs/heads/feat\nmark :1\n${when(2)}${data("feat's record")}from ${feat0}\n`;
  stream += `M 100644 inline docs/evidence/2059/${feat0}.jsonl\n${data(`${JSON.stringify(record)}\n`)}`;
  for (let k = 1; k <= LEVELS; k++) {
    stream += `commit refs/heads/main\nmark :${2 * k}\n${when(2 * k + 1)}${data(`main ${k}`)}from ${k === 1 ? main0 : `:${2 * k - 2}`}\n`;
    stream += `M 100644 inline src/m.js\n${data(`${k}\n`)}`;
    stream += `commit refs/heads/feat\nmark :${2 * k + 1}\n${when(2 * k + 2)}${data(`catch up ${k}`)}from :${2 * k - 1}\nmerge :${2 * k}\n`;
    stream += `M 100644 inline src/m.js\n${data(`${k}\n`)}`;
  }
  fastImport(dir, stream);
}

/** The repo, with main as the verifier's HEAD (nothing is checked out: verify reads git objects only). */
function repo() {
  const dir = tmp("onrails-evidence-memory-");
  git(dir, "init", "-q", "-b", "main");
  base(dir);
  catchUps(dir, git(dir, "rev-parse", "main").trim(), git(dir, "rev-parse", "feat").trim());
  return { dir, head: git(dir, "rev-parse", "feat").trim() };
}

/** verify `head`, and its peak resident memory in MB, from a hook loaded before the script. */
function verify(dir, head) {
  const work = tmp("onrails-evidence-peak-");
  const hook = join(work, "peak.mjs");
  const peak = join(work, "peak.txt");
  writeFileSync(hook, `import { writeFileSync } from "node:fs";\nprocess.on("exit", () => writeFileSync(${JSON.stringify(peak)}, String(process.resourceUsage().maxRSS)));\n`);
  const body = join(work, "body.md");
  writeFileSync(body, `## Summary\n\nChecks:\n- ${CLAIM}\n`);
  const r = spawnSync(process.execPath, ["--import", pathToFileURL(hook).href, SCRIPT, "verify", "9", "--repo", "acme/app", "--sha", head, "--body-file", body], { cwd: dir, encoding: "utf8", env: safeEnv(GIT_ENV), timeout: 120000 });
  return { ...r, mb: Number(readFileSync(peak, "utf8")) / 1024 };
}

test(`AC-2059-1: WHEN a record with one artifact sits under ${LEVELS} catch-up merges in a row in a tree of ${FILES} files THEN verify's peak memory stays under 200 MB and its verdict is main's`, unixOnly, () => {
  const { dir, head } = repo();
  const r = verify(dir, head);
  // Main's verdict, d9c5d35's and #2057's alike: the record backs the claim through every clean catch-up merge.
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout, `Evidence: verified 1 claim(s) @ ${head}\n`);
  assert.ok(r.mb < 200, `verify's peak memory was ${Math.round(r.mb)} MB`);
});
