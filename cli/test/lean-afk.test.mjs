// #2579: afk keeps the duration choice, stop detection and the safety basics inline, and loads the long-only unattended
// rules, watchdog and hard stop from references/overnight.md. The test installs the kit a person gets and resolves each
// case of the fixture through the entry file's References table, in both installed mirrors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const MIRRORS = [".agents/skills", ".claude/skills"];
// The entry file's UTF-8 bytes on aimain before #2579 (711db42b), the same on both mirrors.
const BYTES_BEFORE = 12976;

// The acceptance fixture: what each break resolves to.
const FIXTURE = [
  { case: "short break (lunch)", break: "short", loads: [] },
  { case: "overnight absence", break: "long", loads: ["references/overnight.md"] },
];

// The complete long-run watchdog and hard-stop procedure, in its shutdown order.
const LONG_ONLY = [
  "## Unattended rules",
  "**Never:** deploy to production",
  "## Watchdog and hard stop",
  "`node .agents/skills/coordinate/scripts/timer.mjs should-arm` must exit 1",
  "any builder with no new commit in 20 minutes is stuck",
  "check `gh api rate_limit`",
  "`timer.mjs supervise` must print `alive`",
  "On the other levels, the default is 10 hours.",
  "stop the sweep timer and the supervisor",
  "run `/retro` once",
  "insights.mjs land --now --repo <owner>/<repo>",
  "`node .agents/skills/ask/scripts/procs.mjs stop mine`",
  "`node .agents/skills/ask/scripts/machine.mjs report`",
  "write the final state with its findings to `docs/state.md`, and stop.",
];

// What every break keeps inline: the choice, stop detection and the long-mode safety prerequisites.
const INLINE = [
  "1. **How long?**",
  "**\"brb\", \"hold on\" or \"pause\" on its own** is a pause",
  "\"I'm done for the day\" with no loop to keep going is a stop.",
  "**Short break** (under about 2 hours): the loop keeps going as normal.",
  "preflight-identity.mjs --unattended",
  "agents have **test credentials only;**",
];

/** The References table rows of an entry file, as [path, load when]. */
function references(entry) {
  const table = entry.slice(entry.indexOf("\n## References"));
  return [...table.matchAll(/^\| `([^`]+)` \| ([^|]+) \|$/gm)].map((m) => [m[1], m[2].trim()]);
}

/** The instructions a break resolves to: the entry file plus each indexed file whose row names that break. */
function resolve(dir, root, kind) {
  const entry = readFileSync(`${dir}/${root}/afk/SKILL.md`, "utf8");
  const word = kind === "long" ? "Long break" : "Short break";
  const loads = references(entry).filter(([, when]) => when.startsWith(word)).map(([path]) => path);
  for (const path of loads) assert.ok(exists(dir, `${root}/afk/${path}`), `${root}/afk indexes ${path}, which is installed`);
  const text = [entry, ...loads.map((path) => readFileSync(`${dir}/${root}/afk/${path}`, "utf8"))].join("\n");
  return { entry, loads, text };
}

test("AC-2579-1: WHEN a short break and an overnight absence resolve their instructions THEN only the overnight path includes the complete long-run watchdog and hard-stop procedure", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of MIRRORS) {
    for (const c of FIXTURE) {
      const { entry, loads, text } = resolve(dir, root, c.break);
      assert.deepEqual(loads, c.loads, `${root} · ${c.case}: the indexed files it loads`);
      for (const line of INLINE) assert.ok(entry.includes(line), `${root} · ${c.case}: the entry keeps ${line}`);
      // An eager copy left in the entry file would reach the short break too.
      for (const line of LONG_ONLY) assert.ok(!entry.includes(line), `${root}: ${line} is not in the entry file`);
      if (c.break === "short") continue;
      let at = -1;
      for (const line of LONG_ONLY) {
        const next = text.indexOf(line, at + 1);
        assert.ok(next > at, `${root} · ${c.case}: ${line} is there, in order`);
        at = next;
      }
    }
    const entry = readFileSync(`${dir}/${root}/afk/SKILL.md`, "utf8");
    assert.match(entry, /- \*\*Long\*\* \(the night, or longer\): [^\n]*`references\/overnight\.md`\. Load it now\./, `${root}: the long choice names the file`);
    const after = Buffer.byteLength(entry, "utf8");
    assert.ok(after < BYTES_BEFORE, `${root}/afk/SKILL.md is smaller: ${BYTES_BEFORE} bytes before, ${after} after`);
  }
});
