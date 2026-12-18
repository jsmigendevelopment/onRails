import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

// #2743 slice 5: the GitHub API recovery details load only when the rate check finds the budget low or spent.
// The checked-in plugin CLI carries the bundled core kit, so this installs what a person gets and reads both mirrors.
const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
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

function install() {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  return dir;
}

test("AC-12182020-1: WHEN a worker reads coordinate without the special task THEN its initial SKILL.md uses fewer bytes and omits the full walkthrough", () => {
  const dir = install();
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
  const dir = install();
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
