import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

// #2575: the Show it procedure loads only for a visible change. The checked-in plugin CLI carries the bundled core
// kit, so this installs what a person gets and reads both mirrors there.
const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
// build/SKILL.md on aimain bddeea9b, before the procedure moved out.
const BEFORE_BYTES = 30338;

/** Relative Markdown link targets in a text, resolved against the folder of `path` (repo-relative, posix). */
function links(path, text) {
  return [...text.matchAll(/\]\((?!https?:|#)([^)#\s]+)/g)].map((m) => posix.normalize(posix.join(dirname(path), m[1])));
}

/** Step 11 of the build entry: its first line and its sub-bullets, up to step 12. */
function step11(entry) {
  const start = entry.indexOf("\n11. ");
  assert.ok(start > 0, "found build step 11");
  return entry.slice(start + 1, entry.indexOf("\n12. ", start));
}

test("AC-2575-1: WHEN a CLI-only change and a visible view change reach step 11 THEN only the view path loads the complete preview procedure, including the standalone demo handoff", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills", ".claude/skills"]) {
    const entryPath = `${root}/build/SKILL.md`;
    const reference = `${root}/build/references/show-it.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const step = step11(entry);
    const [first] = step.split("\n");
    // The visible path: the decision stays inline and points at the procedure, which is installed.
    assert.match(first, /Did the step change what the person sees \(a page, screen or view\)\? Then read/, entryPath);
    assert.ok(links(entryPath, first).includes(reference), `${entryPath} step 11 links ${reference}`);
    assert.ok(exists(dir, reference), `${reference} is installed`);
    assert.match(first, /put the look in your report and the pull request/, `${entryPath} keeps the evidence requirement`);
    // The CLI-only path: step 11 says it loads nothing.
    const cliOnly = first.split(". ").find((s) => s.includes("only the command line"));
    assert.ok(cliOnly, `${entryPath} step 11 names the command-line-only case`);
    assert.match(cliOnly, /skips this step and that file/);
    assert.equal(links(entryPath, cliOnly).length, 0, "the command-line-only sentence links nothing");
    // The References table loads it for a visible change only.
    assert.match(entry, /^\| `references\/show-it\.md` \| Step 11, and the change is visible[^|]*Never for a command-line-only change\. \|$/m);
    // No eager copy left in the entry file.
    assert.doesNotMatch(entry, /^## Show it$/m, `${entryPath} has no Show it section`);
    assert.doesNotMatch(entry, /playwright screenshot|screenshots\/pr-<n>|show the person #<n>/, `${entryPath} carries no procedure`);
    assert.ok(Buffer.byteLength(entry, "utf8") < BEFORE_BYTES, `${entryPath} is smaller than ${BEFORE_BYTES} B`);
    // The reference holds the complete procedure: registry, fakes, screenshots, feedback and the built-alone handoff.
    const proc = readFileSync(`${dir}/${reference}`, "utf8");
    assert.match(proc, /^\*\*Built alone\*\* \(the person started you, no coordinator and no live thread above you\): you show it, steps 1 to 4, on the fixed port\./m);
    assert.match(proc, /procs\.mjs start --why "show the person #<n>" --until "the person leaves" -- pnpm dev/);
    assert.match(proc, /Keys missing\? Run on the fakes:\*\* the memory repositories and test keys\. Name each part that is faked or off/);
    assert.match(proc, /\*\*On their machine:\*\* the link, the page to open and the try line\./);
    assert.match(proc, /pnpm exec playwright screenshot --viewport-size=1280,800/);
    assert.match(proc, /\*\*Ask what to change:\*\* "Anything you'd change\?"/);
    assert.match(proc, /^\*\*Done when\*\* built alone:/m);
  }
});
