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

// #2679: the pull request procedure loads only when the branch becomes a pull request.
// build/SKILL.md on aimain 581c03f4, before the procedure moved out.
const BEFORE_2679_BYTES = 25516;

/** A numbered step of the build entry: its first line and its sub-bullets, up to the next step. */
function entryStep(entry, n) {
  const start = entry.indexOf(`\n${n}. `);
  assert.ok(start > 0, `found build step ${n}`);
  return entry.slice(start + 1, entry.indexOf(`\n${n + 1}. `, start));
}

test("AC-2679-1: WHEN the installed build instructions are followed for a local-only build and for preparing a PR THEN only the latter path loads the full reference and both paths retain their required steps", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills", ".claude/skills"]) {
    const entryPath = `${root}/build/SKILL.md`;
    const reference = `${root}/build/references/pull-request.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const twelve = entryStep(entry, 12);
    const [first] = twelve.split("\n");
    // The pull request path: the trigger links the procedure, and the link resolves to an installed file.
    assert.match(first, /^12\. \*\*Open the pull request\*\* only after these, which every path runs, local mode \(step 13\) included\./, entryPath);
    assert.ok(links(entryPath, first).includes(reference), `${entryPath} step 12 links ${reference}`);
    assert.ok(exists(dir, reference), `${reference} is installed`);
    assert.match(entry, /^\| `references\/pull-request\.md` \| Step 12, once its checks pass and the branch becomes a pull request\. Never in local mode\. \|$/m);
    // The local-only path: step 12 says it skips the file, and step 13 links nothing to it.
    const local = first.split(". ").find((s) => s.startsWith("Local mode opens no pull request"));
    assert.ok(local, `${entryPath} step 12 names the local-mode case`);
    assert.match(local, /skips that file/);
    assert.equal(links(entryPath, local).length, 0, "the local-mode sentence links nothing");
    const thirteen = entryStep(entry, 13);
    assert.match(thirteen, /\*\*No pull request\*\* when your brief says "Local mode"/);
    assert.ok(!links(entryPath, thirteen).includes(reference), "step 13 never loads the procedure");
    // Both paths keep the checks that stay in step 12: the counterexample, evidence, self-attack, size and Hands-on.
    assert.match(twelve, /\*\*First, try to prove it wrong\*\* \(#2318\)\. Spend up to 45 seconds/);
    assert.match(twelve, /`node \.agents\/skills\/build\/scripts\/check-counterexample\.mjs <body-file>`/);
    assert.match(twelve, /\*\*Leave evidence for every check you claim\*\* \(#1349\)[^\n]*evidence\.mjs run --issue <n>/);
    assert.match(twelve, /Commit the records last \(`docs\/evidence\/`\)/);
    assert.match(twelve, /run the self-attack pass \(#372\) on your own diff/);
    assert.match(twelve, /\*\*Check your size first:\*\* `node \.agents\/skills\/coordinate\/scripts\/pr-size\.mjs --base origin\/main`/);
    assert.match(twelve, /\*\*Hands-on\*\* automation[^\n]*Don't open it unless the person said to\./);
    // The local finish duties stay in the entry.
    const fourteen = entry.slice(entry.indexOf("\n14. ") + 1, entry.indexOf("\n## Code rules"));
    assert.match(fourteen, /insights\.mjs write job job=build issue=<n> pr=<pr> sha=<sha>/);
    assert.match(fourteen, /`<pr>` is `null` with no pull request/);
    assert.match(fourteen, /\*\*Stop what you started for this issue:\*\*/);
    // No second copy in the entry, and the entry got smaller.
    assert.doesNotMatch(entry, /body-record\.mjs|missing-records\.mjs|deploy:preview|event pr-opened|outcome=pr-opened|gh pr create --draft/, `${entryPath} carries no procedure`);
    assert.ok(Buffer.byteLength(entry, "utf8") < BEFORE_2679_BYTES, `${entryPath} is smaller than ${BEFORE_2679_BYTES} B`);
    // The reference holds the complete procedure: draft and body, run line, body record, missing records, preview, board.
    const proc = readFileSync(`${dir}/${reference}`, "utf8");
    assert.match(proc, /^1\. \*\*Open the pull request as a draft\*\* \(`gh pr create --draft`[^\n]*`Closes #<n>`[^\n]*Authorized by: <file>/m);
    assert.match(proc, /the `Counterexample tried:` line, the `Checks:` lines from `evidence\.mjs run`, the self-attack attempts/);
    assert.match(proc, /^2\. \*\*End the body\*\* with the output of `node \.agents\/skills\/coordinate\/scripts\/insights\.mjs line job job=build issue=<n> outcome=pr-opened/m);
    assert.match(proc, /^3\. \*\*Post the description's body record,\*\*[^\n]*body-record\.mjs line --json <saved\.json> <n> --expect/m);
    assert.match(proc, /^4\. \*\*Before you post the ready line,\*\*[^\n]*missing-records\.mjs <n>/m);
    assert.match(proc, /^5\. \*\*Post the preview,\*\*[^\n]*pnpm deploy:preview <n>/m);
    assert.match(proc, /^6\. \*\*Then add\*\* `node \.agents\/skills\/coordinate\/scripts\/board\.mjs event pr-opened/m);
    assert.match(proc, /Local mode \(step 13\) opens no pull request and doesn't load this file\./);
  }
});
