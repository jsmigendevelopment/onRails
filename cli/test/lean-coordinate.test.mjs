// #2741 (slice 5): coordinate step 8 keeps the test-only deploy trigger inline and loads the deploy procedure (the clean
// checkout, a failed deploy, the qa smoke handoff and the uplink) from references/test-deploy.md only after a merge.
// The tests install the kit a person gets and resolve each path through the entry file's References table, in both
// installed mirrors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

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

// #2743 slice 5: the GitHub API recovery details load only when the rate check finds the budget low or spent.
// The checked-in plugin CLI carries the bundled core kit, so this installs what a person gets and reads both mirrors.
// coordinate/SKILL.md on aimain d595d40c, before the recovery details moved out: the whole file and the section.
const BEFORE_BYTES = 94224;
const BEFORE_SECTION_BYTES = 2544;

/** Relative Markdown link targets in a text, resolved against the folder of `path` (repo-relative, posix). */
function links(path, text) {
  return [...text.matchAll(/\]\((?!https?:|#)([^)#\s]+)/g)].map((m) => posix.normalize(posix.join(dirname(path), m[1])));
}

/** A `## ` section of a Markdown file, heading included, up to the next `## `. */
function section(text, heading) {
  const start = text.indexOf(`\n## ${heading}\n`);
  assert.ok(start >= 0, `found section ${heading}`);
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start + 1, end < 0 ? text.length : end + 1);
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

test("AC-12182020-1: WHEN a worker reads coordinate without the special task THEN its initial SKILL.md uses fewer bytes and omits the full walkthrough", () => {
  const dir = installed();
  for (const root of [".agents/skills", ".claude/skills"]) {
    const entryPath = `${root}/coordinate/SKILL.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const api = section(entry, "Go easy on the GitHub API");
    // The trigger stays: the rate check and both conditions it watches for.
    assert.match(api, /\*\*Check `gh api rate_limit` before a sweep\.\*\*/, entryPath);
    assert.match(api, /\*\*Under 20% left on either:\*\* start no new builders and sweep every 30 minutes, as "Low or exhausted API"/, entryPath);
    assert.match(api, /\*\*Rate-limited:\*\* `remaining` is 0 on either, or any `gh` call fails with a rate-limit 403 or 429\. Switch to local mode/, entryPath);
    assert.match(api, /until the later of the two `reset` times\.[^\n]*an ℹ️ FYI with that time\./, `${entryPath} keeps the reset-time report`);
    // The walkthrough is gone from the entry: the timer mechanics and the secondary limit.
    assert.doesNotMatch(entry, /T interval 30|T interval 10|A repeating timer: only on `changed`/, `${entryPath} carries no timer walkthrough`);
    assert.doesNotMatch(entry, /retry-after/, `${entryPath} carries no secondary-limit detail`);
    // Smaller, in the section and in the whole file.
    assert.ok(Buffer.byteLength(api, "utf8") < BEFORE_SECTION_BYTES, `${entryPath} API section is under ${BEFORE_SECTION_BYTES} B`);
    assert.ok(Buffer.byteLength(entry, "utf8") < BEFORE_BYTES, `${entryPath} is under ${BEFORE_BYTES} B`);
  }
});

test("AC-12182020-2: WHEN the existing rate check detects low remaining capacity or exhaustion THEN the entry point routes to readable instructions preserving the 20% threshold, reset time reporting and local-cache handoff", () => {
  const dir = installed();
  for (const root of [".agents/skills", ".claude/skills"]) {
    const entryPath = `${root}/coordinate/SKILL.md`;
    const reference = `${root}/coordinate/references/local-mode.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const api = section(entry, "Go easy on the GitHub API");
    // Both the low line and the spent line link the reference, and the link resolves to an installed file.
    for (const trigger of ["**Under 20% left on either:**", "**Rate-limited:**"]) {
      const route = api.split("\n").find((l) => l.includes(trigger));
      assert.ok(route, `${entryPath} has the ${trigger} line`);
      assert.ok(links(entryPath, route).includes(reference), `${entryPath} ${trigger} routes to ${reference}`);
      assert.match(route, /"Low or exhausted API"/);
    }
    assert.ok(exists(dir, reference), `${reference} is installed`);
    // The cache handoff stays a mandatory inline step, and the References table loads the file for both conditions.
    assert.match(api, /\*\*Save each sweep's lists\*\* where local mode reads them: the cache in `board\.md`, "Render"\./);
    assert.match(entry, /^\| `references\/local-mode\.md` \| [^|]*GitHub's API is rate-limited or under 20% left\. \|$/m);
    // The reference holds the full procedure.
    const ref = readFileSync(`${dir}/${reference}`, "utf8");
    const low = section(ref, "Low or exhausted API");
    assert.match(low, /\*\*Under 20% left\*\* on `resources\.core` or `resources\.graphql`: not local mode yet\. Sweep every 30 minutes and start no new builders: `T interval 30`\. Back above 20%: `T interval 10`\./);
    assert.match(low, /A repeating timer: only on `changed`, stop it and arm one at the new interval/);
    assert.match(low, /the later of the two `reset` times, or, for a secondary limit, `retry-after` seconds after the failed call/);
    assert.match(low, /an ℹ️ FYI with that reset time/);
    assert.match(low, /\*\*Hand off through the local cache:\*\* every sweep saves its lists \(`<project>-issues\.json` and `<project>-prs\.json`\)/);
    // Its own link to the report rule resolves too.
    for (const target of links(reference, low)) assert.ok(exists(dir, target), `${reference} links ${target}, which is installed`);
  }
});
