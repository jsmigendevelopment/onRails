// #2071: evidence.mjs verify on a record under catch-up merges of main in a row, with FILES files changed after the
// record. Each level's list of changed paths was held by the recursion in afterCatchUp() and cached by codeChanged(), so
// memory grew with changed files × levels: about 1 GB here. The history is built with `git fast-import`, so the fixture
// costs seconds. A preload hook writes verify's peak resident memory (maxRSS) to a file when it exits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { git } from "./pr-rules-fakes.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/evidence.mjs", import.meta.url));
const FILES = 30000;
const LEVELS = 60;
const CLAIM = "node -e 0";
const GIT_ENV = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

const data = (text) => `data ${Buffer.byteLength(text)}\n${text}\n`;
const when = (i) => `committer t <t@example.com> ${1796083200 + i * 60} +0000\n`;
const path = (i) => `big/d${Math.floor(i / 1000)}/f${i}.txt`;

function fastImport(dir, stream) {
  const r = spawnSync("git", ["fast-import", "--quiet"], { cwd: dir, input: stream, encoding: "utf8", env: safeEnv(GIT_ENV) });
  assert.equal(r.status, 0, r.stderr);
}

/** Every FILES file set to blob `mark`: the change of FILES paths. */
const touchAll = (mark) => Array.from({ length: FILES }, (_, i) => `M 100644 :${mark} ${path(i)}\n`).join("");

/** Main's first commit: FILES files that share one blob, and src/m.js. feat forks from it, adds src/f.js and its record
 * for CLAIM at that commit. Then `after` ("feat" or "main") changes all FILES files, and LEVELS rounds follow: main
 * changes src/m.js, and feat merges main cleanly (the merge's tree is git's merge of its parents). */
function repo(after) {
  const dir = tmp("onrails-evidence-changed-");
  git(dir, "init", "-q", "-b", "main");
  let stream = `blob\nmark :1\n${data("same\n")}blob\nmark :2\n${data("changed\n")}`;
  stream += `commit refs/heads/main\nmark :3\n${when(0)}${data("main 0")}${touchAll(1)}M 100644 inline src/m.js\n${data("0\n")}`;
  stream += `commit refs/heads/feat\nmark :4\n${when(1)}${data("feature")}from :3\nM 100644 inline src/f.js\n${data("feature\n")}`;
  fastImport(dir, stream);
  const feat0 = git(dir, "rev-parse", "feat").trim();
  const record = { v: 1, issue: 2071, command: CLAIM, exit_code: 0, seconds: 1, sha: feat0, artifacts: {}, at: "2026-12-01T00:00:00.000Z", tool: "evidence.mjs 1" };
  stream = `blob\nmark :2\n${data("changed\n")}`;
  stream += `commit refs/heads/feat\nmark :3\n${when(2)}${data("feat's record")}from ${feat0}\n`;
  stream += `M 100644 inline docs/evidence/2071/${feat0}.jsonl\n${data(`${JSON.stringify(record)}\n`)}`;
  stream += `commit refs/heads/${after}\nmark :4\n${when(3)}${data(`${after} changes every file`)}from ${after === "feat" ? ":3" : "refs/heads/main^0"}\n${touchAll(2)}`;
  let featMark = after === "feat" ? 4 : 3;
  let mainMark = after === "main" ? 4 : null;
  for (let k = 1; k <= LEVELS; k++) {
    const m = 2 * k + 3;
    stream += `commit refs/heads/main\nmark :${m}\n${when(m)}${data(`main ${k}`)}from ${mainMark ? `:${mainMark}` : "refs/heads/main^0"}\n`;
    stream += `M 100644 inline src/m.js\n${data(`${k}\n`)}`;
    // The first catch-up brings main's change of every file, where main made it.
    const brought = k === 1 && after === "main" ? touchAll(2) : "";
    stream += `commit refs/heads/feat\nmark :${m + 1}\n${when(m + 1)}${data(`catch up ${k}`)}from :${featMark}\nmerge :${m}\n`;
    stream += `${brought}M 100644 inline src/m.js\n${data(`${k}\n`)}`;
    mainMark = m;
    featMark = m + 1;
  }
  fastImport(dir, stream);
  return { dir, head: git(dir, "rev-parse", "feat").trim(), feat0 };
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

test(`AC-2071-1: WHEN a record sits under ${LEVELS} catch-up merges in a row and the branch changes ${FILES} files after it THEN verify's peak memory stays under 200 MB and its verdict is main's`, unixOnly, () => {
  const { dir, head, feat0 } = repo("feat");
  const r = verify(dir, head);
  // Main's verdict: the branch's own change sits under every catch-up, so each level fails and the head's is shown: the
  // FILES files and src/m.js, in git's path order.
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const shown = "big/d0/f0.txt, big/d0/f1.txt, big/d0/f10.txt, big/d0/f100.txt, big/d0/f101.txt and 29996 more";
  assert.equal(r.stdout, `Evidence: fail @ ${head}\n  - claim "${CLAIM}": changed after its record at ${feat0.slice(0, 12)} (docs/evidence/2071/${feat0}.jsonl:1): ${shown}\n`);
  assert.ok(r.mb < 200, `verify's peak memory was ${Math.round(r.mb)} MB`);
});

test(`AC-2071-1: WHEN a record sits under ${LEVELS} catch-up merges in a row and main changes ${FILES} files after it THEN verify's peak memory stays under 200 MB and its verdict is main's`, unixOnly, () => {
  const { dir, head } = repo("main");
  const r = verify(dir, head);
  // Main's verdict: every changed file came in through a clean catch-up merge, so the record still backs the claim.
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout, `Evidence: verified 1 claim(s) @ ${head}\n`);
  assert.ok(r.mb < 200, `verify's peak memory was ${Math.round(r.mb)} MB`);
});
