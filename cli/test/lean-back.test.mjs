// #2684: back runs the version probe on every return, and loads the update routing (the plan run and its pr, wait,
// suggest and none branches) from references/update.md only when a newer release shows or an update is already open.
// The test installs the kit a person gets and resolves both paths through the entry file's References table, in both
// installed mirrors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const MIRRORS = [".agents/skills", ".claude/skills"];
// The entry file's UTF-8 bytes on aimain before #2684 (f32aa995), the same on both mirrors.
const BYTES_BEFORE = 19699;

// The acceptance fixture: what each installation state resolves to.
const FIXTURE = [
  { case: "up-to-date installation", newer: false, loads: [] },
  { case: "newer version or an existing update", newer: true, loads: ["references/update.md"] },
];

// The complete update routing, in its order.
const UPDATE_ONLY = [
  "--paginate --slurp > <cache>/<project>-update-prs.json",
  "latest.mjs plan --prs <cache>/<project>-update-prs.json --issues <cache>/<project>-update-issues.json`",
  "`plan` exits 2 when a list can't be read: open nothing.",
  "- `pr`: **on Full,** file the issue \"Update onRails to <version>\"",
  "branch `feat/<n>-update-onrails`",
  "- `wait`: open no update.",
  "- `suggest`: only the line. A major version (`fyi` is true) also goes out as an ℹ️ FYI",
  "`[updates] on_full = \"suggest\"`",
  "- `none`: nothing is behind.",
];

// What every return keeps inline: the unconditional probe, its place in the report, the trigger and the quiet outcomes.
const INLINE = [
  "run `node .agents/skills/update/scripts/latest.mjs line --report-unavailable` on every `/back`.",
  "Put that line second in the report, right after the last-merge line (step 5), as it is.",
  "Load `references/update.md` now and follow it",
  "A quiet line means nothing is behind (`none`).",
  "is `unavailable`: it stays in the report as it is.",
  "**Preflight first:**",
  "**the orphan sweep:**",
  "**the launch ledger**",
  "**the loop check:**",
];

/** The References table rows of an entry file, as [path, load when]. */
function references(entry) {
  const table = entry.slice(entry.indexOf("\n## References"));
  return [...table.matchAll(/^\| `([^`]+)` \| ([^|]+) \|$/gm)].map((m) => [m[1], m[2].trim()]);
}

/** The instructions a return resolves to: the entry file plus each indexed file whose row fits a newer release. */
function resolve(dir, root, newer) {
  const entry = readFileSync(`${dir}/${root}/back/SKILL.md`, "utf8");
  const loads = newer ? references(entry).filter(([, when]) => /names a newer release/.test(when)).map(([path]) => path) : [];
  for (const path of loads) assert.ok(exists(dir, `${root}/back/${path}`), `${root}/back indexes ${path}, which is installed`);
  const text = [entry, ...loads.map((path) => readFileSync(`${dir}/${root}/back/${path}`, "utf8"))].join("\n");
  return { entry, loads, text };
}

test("AC-2684-1: WHEN the installed back instructions are followed for an up-to-date installation and for a newer version or an existing update THEN only the latter path loads the full reference and both paths retain their required steps", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of MIRRORS) {
    for (const c of FIXTURE) {
      const { entry, loads, text } = resolve(dir, root, c.newer);
      assert.deepEqual(loads, c.loads, `${root} · ${c.case}: the indexed files it loads`);
      for (const line of INLINE) assert.ok(entry.includes(line), `${root} · ${c.case}: the entry keeps ${line}`);
      // A second inline copy left in the entry file would reach the up-to-date path too.
      for (const line of UPDATE_ONLY) assert.ok(!entry.includes(line), `${root}: ${line} is not in the entry file`);
      if (!c.newer) continue;
      let at = -1;
      for (const line of UPDATE_ONLY) {
        const next = text.indexOf(line, at + 1);
        assert.ok(next > at, `${root} · ${c.case}: ${line} is there, in order`);
        at = next;
      }
    }
    const entry = readFileSync(`${dir}/${root}/back/SKILL.md`, "utf8");
    assert.match(entry, /\*\*The line names a newer release\*\*[^\n]*\*\*or an update is already open\*\*[^\n]*`references\/update\.md`/, `${root}: the trigger names the file`);
    assert.equal(references(entry).length, 1, `${root}: one indexed reference`);
    const after = Buffer.byteLength(entry, "utf8");
    assert.ok(after < BYTES_BEFORE, `${root}/back/SKILL.md is smaller: ${BYTES_BEFORE} bytes before, ${after} after`);
  }
});
