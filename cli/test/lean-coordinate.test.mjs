// #2741 (slice 5): coordinate step 8 keeps the test-only deploy trigger inline and loads the deploy procedure (the clean
// checkout, a failed deploy, the qa smoke handoff and the uplink) from references/test-deploy.md only after a merge.
// The tests install the kit a person gets and resolve each path through the entry file's References table, in both
// installed mirrors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const MIRRORS = [".agents/skills", ".claude/skills"];
const SKILL = "coordinate";
// The entry file's UTF-8 bytes on aimain before #2741 (d595d40c), the same on both mirrors.
const BYTES_BEFORE = 94224;
const REF = "references/test-deploy.md";

// The acceptance fixture: what each read resolves to.
const FIXTURE = [
  { case: "routine coordinate read", special: false, loads: [] },
  { case: "a merge needs deployment to a test host", special: true, loads: [REF] },
];

// The walkthrough the entry file no longer carries: a copy left inline would reach every read.
const GONE = [
  "In your own checkout of main, `git pull --ff-only`, then run the stack pack's deploy script",
  "it deploys only a clean checkout at `origin/main`, smoke-tests it and rolls back on a failure",
  "A pack with no deploy script: its `PACK.md` names the command.",
  "Then start a fresh agent with \"**Use the `qa` skill, smoke mode.**\" If it fails, open a bug issue.",
  "For each outcome in a successful deploy record, run `node .agents/skills/coordinate/scripts/board.mjs uplink deploy <outcome-id> <deployed-sha> --project <project>`.",
  "Skip failed or rolled-back deploys.",
];

// What the special case reaches through the indexed reference, in its order.
const REACHED = [
  "Test only: never production, and never from a workflow.",
  "In your own checkout of main, `git pull --ff-only`, then run the stack pack's deploy script",
  "it deploys only a clean checkout at `origin/main`, smoke-tests it and rolls back on a failure",
  "A pack with no deploy script: its `PACK.md` names the command.",
  "**A failed deploy is a bug issue.**",
  "Then start a fresh agent with \"**Use the `qa` skill, smoke mode.**\" If it fails, open a bug issue.",
  "For each outcome in a successful deploy record, run `node .agents/skills/coordinate/scripts/board.mjs uplink deploy <outcome-id> <deployed-sha> --project <project>`.",
  "Skip failed or rolled-back deploys.",
];

// What every read keeps inline: the trigger and the mandatory steps.
const INLINE = [
  "8. **After the merge, deploy main to test** from the session, never from a workflow",
  "`pnpm deploy:test` on the web pack",
  "Load `references/test-deploy.md` now",
  "**Check main.** Main's own commit, not a pull request's.",
];

const fits = (when) => when.startsWith("Step 8, a merge to deploy");

/** The References table rows of an entry file, as [path, load when]. */
function references(entry) {
  const table = entry.slice(entry.indexOf("\n## References"));
  return [...table.matchAll(/^\| `([^`]+)` \| ([^|]+) \|$/gm)].map((m) => [m[1], m[2].trim()]);
}

function installed() {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  return dir;
}

/** The instructions a read resolves to: the entry file plus each indexed file whose row fits, for the special case. */
function resolve(dir, root, special) {
  const folder = join(dir, root, SKILL);
  const entry = readFileSync(join(folder, "SKILL.md"), "utf8");
  const loads = special ? references(entry).filter(([, when]) => fits(when)).map(([path]) => path) : [];
  for (const path of loads) assert.ok(existsSync(join(folder, path)), `${root}/${SKILL} indexes ${path}, which is installed`);
  const text = [entry, ...loads.map((path) => readFileSync(join(folder, path), "utf8"))].join("\n");
  return { entry, loads, text };
}

/** The `../` paths a file names, each resolved from the file's own folder. */
function relativeTargets(file) {
  return [...readFileSync(file, "utf8").matchAll(/`(\.\.\/[^`\s]+)`/g)].map((m) => join(dirname(file), m[1]));
}

test("AC-12182010-1: WHEN a worker reads coordinate without the special task THEN its initial SKILL.md uses fewer bytes and omits the full walkthrough", () => {
  const dir = installed();
  for (const root of MIRRORS) {
    const { entry, loads } = resolve(dir, root, false);
    assert.deepEqual(loads, [], `${root}: a routine read loads no reference`);
    const after = Buffer.byteLength(entry, "utf8");
    assert.ok(after < BYTES_BEFORE, `${root}/${SKILL}/SKILL.md is smaller: ${BYTES_BEFORE} bytes before, ${after} after`);
    for (const line of INLINE) assert.ok(entry.includes(line), `${root}: the entry keeps ${line}`);
    for (const line of GONE) assert.ok(!entry.includes(line), `${root}: ${line} is not in the entry file`);
  }
});

test("AC-12182010-2: WHEN a merge needs deployment to a test host THEN the entry point routes to readable instructions preserving the test-only boundary, failure reporting and existing smoke handoff", () => {
  const dir = installed();
  for (const root of MIRRORS) {
    const entry = readFileSync(join(dir, root, SKILL, "SKILL.md"), "utf8");
    assert.deepEqual(references(entry).filter(([, when]) => fits(when)).map(([path]) => path), [REF], `${root}: ${REF} is indexed once`);
    for (const c of FIXTURE) {
      const { loads, text } = resolve(dir, root, c.special);
      assert.deepEqual(loads, c.loads, `${root} · ${c.case}: the indexed files it loads`);
      if (!c.special) continue;
      let at = -1;
      for (const line of REACHED) {
        const next = text.indexOf(line, at + 1);
        assert.ok(next > at, `${root} · ${c.case}: ${line} is there, in order`);
        at = next;
      }
    }
    // Every path the reference names resolves in the installed kit: no dangling pointer.
    for (const target of relativeTargets(join(dir, root, SKILL, REF))) assert.ok(existsSync(target), `${root}: ${target} resolves`);
  }
});
