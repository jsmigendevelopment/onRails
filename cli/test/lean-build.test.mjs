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

// #2739 slice 3: the run-alone claim and finish load only for a builder running alone.
// build/SKILL.md on aimain 68b6c576, before they moved out.
const BEFORE_2739_BYTES = 23686;

test("AC-12181923-1: WHEN a builder is running alone THEN the installed skill points to the standalone claim example, next-issue handoff, Hands-on stop and timer check", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills", ".claude/skills"]) {
    const entryPath = `${root}/build/SKILL.md`;
    const reference = `${root}/build/references/run-alone.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    // Both triggers, the claim in step 3 and the finish in step 14, link the reference, and it is installed.
    const claim = entryStep(entry, 3).split("\n").find((l) => l.includes("**Run alone**"));
    assert.ok(claim, `${entryPath} step 3 names the run-alone claim`);
    assert.ok(links(entryPath, claim).includes(reference), `${entryPath} step 3 links ${reference}`);
    const finish = entry.slice(entry.indexOf("\n14. ") + 1, entry.indexOf("\n## Code rules")).split("\n").find((l) => l.includes("**Run alone:**"));
    assert.ok(finish, `${entryPath} step 14 names the run-alone finish`);
    assert.ok(links(entryPath, finish).includes(reference), `${entryPath} step 14 links ${reference}`);
    assert.ok(exists(dir, reference), `${reference} is installed`);
    for (const target of links(entryPath, entry).filter((p) => p.startsWith(`${root}/build/references/`))) {
      assert.ok(exists(dir, target), `${entryPath} links ${target}, which is installed`);
    }
    assert.match(entry, /^\| `references\/run-alone\.md` \| Steps 2, 3 and 14, and you run alone\. Never when the loop or the live thread launched you\. \|$/m);
    // The reference holds each instruction, in the order it is used: claim, try line, Hands-on, handoff, timer, done.
    const proc = readFileSync(`${dir}/${reference}`, "utf8");
    const at = (re) => {
      const m = proc.match(re);
      assert.ok(m, `${reference} has ${re}`);
      return m.index;
    };
    const order = [
      at(/^Claimed by <session> at <time> · branch <your branch>$/m),
      at(/never comment a second/),
      at(/^1\. \*\*Give the try line:\*\*/m),
      at(/^2\. \*\*Hands-on\*\* automation[^\n]*Stop here and report/m),
      at(/^3\. \*\*Otherwise, keep the loop moving:\*\* open `coordinate`[^\n]*starts the next ready issue\./m),
      at(/^4\. \*\*The timer check:\*\*[^\n]*timer\.mjs should-arm`[^\n]*none is live/m),
      at(/^5\. \*\*Stop\*\* only on a 🛑 blocker/m),
      at(/^\*\*Done when\*\* the next ready issue has started, or you said why nothing can\.$/m),
    ];
    assert.deepEqual(order, [...order].sort((a, b) => a - b), `${reference} keeps the steps in order`);
  }
});

test("AC-12181923-2: WHEN the agent handles a builder launched by the loop THEN the default read omits the detailed walkthrough and retains branch ownership checks, reporting, no nested launches and the rule against duplicate claims", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills", ".claude/skills"]) {
    const entryPath = `${root}/build/SKILL.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    // No nested launches.
    assert.match(entry, /\*\*Your brief came from another thread\?\*\* Never hand your own job down again: do it yourself/);
    // Branch ownership: the loop's branch, the branch name the hooks allow, and the builder run trailer.
    const three = entryStep(entry, 3);
    assert.match(three, /In the loop, use the branch your brief names\./);
    assert.match(three, /a push from a branch that isn't `feat\/<n>-<short-name>` or `fix\/<n>-<short-name>`/);
    assert.match(three, /`Builder-run: <your session or thread id>`/);
    // The rule against duplicate claims stays in the main text, and in the loop the claim is the coordinator's.
    assert.match(three, /claim only if no claim on the issue names your branch: never a second claim\. In the loop, the claim is the coordinator's\./);
    // Reporting in the loop.
    const fourteen = entry.slice(entry.indexOf("\n14. ") + 1, entry.indexOf("\n## Code rules"));
    assert.match(fourteen, /\*\*In the loop\*\*[^\n]*exit, or go back to the coordinator's step\. Don't wait for the review, and don't reopen `coordinate`\./);
    assert.match(fourteen, /\*\*Briefed by the live thread\?\*\* Take the in-the-loop path too\. Report back to that thread/);
    assert.match(fourteen, /board\.mjs event finished issue=<n>/);
    // The detail lives only in the reference.
    assert.doesNotMatch(entry, /Claimed by <session>|timer\.mjs should-arm|\*\*Done when\*\* the next ready issue|Stop only on a 🛑 blocker/, `${entryPath} carries no run-alone walkthrough`);
    assert.ok(Buffer.byteLength(entry, "utf8") < BEFORE_2739_BYTES, `${entryPath} is smaller than ${BEFORE_2739_BYTES} B`);
  }
});

// #2743 slice 3: the step 5 red, green and refactor walkthrough loads only when the issue carries an `auto` check.
// Step 5 of build/SKILL.md on aimain 31e2e3c5, before the walkthrough moved out, and the whole entry then.
const BEFORE_2743_STEP5_BYTES = 1455;
const BEFORE_2743_BYTES = 23575;

test("AC-12182018-1: WHEN a worker reads build without the special task THEN its initial SKILL.md uses fewer bytes and omits the full walkthrough", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills", ".claude/skills"]) {
    const entryPath = `${root}/build/SKILL.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const five = entryStep(entry, 5);
    // The trigger stays: an `auto` check sends the builder to the walkthrough.
    assert.match(five, /\*\*The issue carries an `auto` check\?\*\* Read \[`references\/testing\.md`\]\(references\/testing\.md\), "The step 5 cycle", before the first test\./, entryPath);
    // The walkthrough's unique long example and sub-steps are not inline any more.
    assert.doesNotMatch(entry, /a visitor is signed out THEN the list answers 401/, `${entryPath} carries no worked example`);
    assert.doesNotMatch(entry, /a batch of tests tests what you imagined/, `${entryPath} carries no walkthrough`);
    assert.doesNotMatch(entry, /Nothing for the next check yet/, `${entryPath} carries no green sub-step`);
    assert.ok(Buffer.byteLength(five, "utf8") < BEFORE_2743_STEP5_BYTES, `${entryPath} step 5 is under ${BEFORE_2743_STEP5_BYTES} B`);
    assert.ok(Buffer.byteLength(entry, "utf8") < BEFORE_2743_BYTES, `${entryPath} is smaller than ${BEFORE_2743_BYTES} B`);
  }
});

// #2625: the App rules load only when application code is in scope, a mixed change included.
// build/SKILL.md on aimain 291ed63f, before the rules moved out.
const BEFORE_2625_BYTES = 22694;

test("AC-2625-1: WHEN the installed build entry is inspected for a kit prose change and for application code is in scope THEN only the latter path loads the full App rules instructions from a working reference", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills", ".claude/skills"]) {
    const entryPath = `${root}/build/SKILL.md`;
    const reference = `${root}/build/references/app-rules.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const at = entry.indexOf("\n## App rules\n");
    assert.ok(at > 0, `${entryPath} keeps an App rules section`);
    const section = entry.slice(at + 1, entry.indexOf("\n## Never", at));
    const sentences = section.split(/(?<=\.)\s+/);
    // The app-code path: the trigger, a mixed change included, links the reference, and the link resolves.
    const appCode = sentences.find((s) => s.includes("**Application code in scope**"));
    assert.ok(appCode, `${entryPath} names the application-code trigger`);
    assert.match(appCode, /alone or beside kit prose/, `${entryPath} sends a mixed change to the rules`);
    assert.ok(links(entryPath, appCode).includes(reference), `${entryPath} App rules links ${reference}`);
    assert.ok(exists(dir, reference), `${reference} is installed`);
    assert.ok(links(entryPath, entryStep(entry, 7)).includes(reference), `${entryPath} step 7 links ${reference}`);
    assert.match(entry, /^\| `references\/app-rules\.md` \| Step 7, and application code is in scope, alone or in a mixed change\. Never for a change confined to kit prose\. \|$/m);
    // The kit-prose path: its sentence loads nothing.
    const prose = sentences.find((s) => s.includes("confined to kit prose"));
    assert.ok(prose, `${entryPath} names the kit-prose case`);
    assert.match(prose, /skips that file/);
    assert.equal(links(entryPath, prose).length, 0, "the kit-prose sentence links nothing");
    // No second inline copy, and a smaller entry.
    assert.doesNotMatch(entry, /\*\*(Rule of three|State|UI layers|Money|Time|Database|Env|Access|Text and events):\*\*|TanStack Query|half-even|Half-even/, `${entryPath} carries no App rules`);
    assert.ok(Buffer.byteLength(entry, "utf8") < BEFORE_2625_BYTES, `${entryPath} is smaller than ${BEFORE_2625_BYTES} B`);
    // The reference holds every rule: architecture and stack links, state, UI, API, data and events.
    const rules = readFileSync(`${dir}/${reference}`, "utf8");
    assert.match(rules, /A mixed change[^\n]*loads this file too/);
    assert.match(rules, /The shape is in `docs\/architecture\.md`\. The how for the server-side rules below is in the conventions guide for the stack in `docs\/stack\.md`'s Backend row/);
    for (const name of ["app-conventions.md", "app-conventions-go.md"]) {
      assert.ok(links(reference, rules).includes(`${root}/build/references/${name}`), `${reference} links ${name}`);
    }
    for (const label of ["Rule of three", "State", "UI layers", "Loading, empty and error states", "Errors", "Logs", "API", "Money", "Time", "Database", "Env", "Access", "Text and events"]) {
      assert.match(rules, new RegExp(`^- \\*\\*${label}:?\\*\\*`, "m"), `${reference} keeps the ${label} rule`);
    }
    assert.match(rules, /Server data in TanStack Query, never copied to a store\./);
    assert.match(rules, /each section is `Suspense` > error boundary > content/);
    assert.match(rules, /public routes under `\/api\/v1`/);
    assert.match(rules, /forward-only migrations that are safe to roll out/);
    assert.match(rules, /Every event in the registry, sent only by `track\(\)`, with no personal data\./);
  }
});

test("AC-12182018-2: WHEN an issue carries an auto acceptance check THEN the entry point routes to readable instructions preserving the failing assertion requirement, AC title and final refactor checks", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills", ".claude/skills"]) {
    const entryPath = `${root}/build/SKILL.md`;
    const reference = `${root}/build/references/testing.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const five = entryStep(entry, 5);
    // The pointer resolves to an installed file, and the References table loads it for this case.
    assert.ok(links(entryPath, five).includes(reference), `${entryPath} step 5 links ${reference}`);
    assert.ok(exists(dir, reference), `${reference} is installed`);
    assert.match(entry, /^\| `references\/testing\.md` \| Step 5, and the issue carries an `auto` acceptance check\./m);
    // The mandatory steps stay inline: test first, the ID title, red on the assertion, green, refactor, the bug test.
    assert.match(five, /Each `auto` acceptance check gets one test, titled with the check's ID, before its code/);
    assert.match(five, /red \(it fails on the assertion\), green \(the least code\), refactor \(every test stays green\)/);
    assert.match(five, /A bug fix starts with a test that reproduces it\./);
    assert.match(five, /\*\*Risky lane:\*\* run the threat list's known-attack tests\./);
    // The reference holds the full walkthrough under the heading the pointer names.
    const proc = readFileSync(`${dir}/${reference}`, "utf8");
    const at = proc.indexOf("\n## The step 5 cycle\n");
    assert.ok(at > 0, `${reference} has "The step 5 cycle"`);
    const cycle = proc.slice(at, proc.indexOf("\n## ", at + 1));
    assert.match(cycle, /a test whose title starts with the check's ID: `AC-12-2: WHEN a visitor is signed out THEN the list answers 401`\. One check per test\./);
    assert.match(cycle, /^1\. \*\*Red\.\*\* [^\n]*watch it fail for the right reason: the assertion, not a typo or a missing import\./m);
    assert.match(cycle, /^2\. \*\*Green\.\*\* Write the least code that makes it pass\. Nothing for the next check yet\./m);
    assert.match(cycle, /^3\. \*\*Refactor\.\*\* Tidy names and repeats while every test stays green\. No new behaviour\./m);
    assert.match(cycle, /a batch of tests tests what you imagined, not what you built/);
    assert.match(cycle, /A bug fix starts with a test that reproduces it \(the `diagnose` skill\)/);
    assert.match(cycle, /Mock only the edges: network, clock, randomness/);
    assert.match(cycle, /Expected values come from the issue or a worked example, never recomputed/);
    assert.match(cycle, /No snapshot tests for logic\. Each test must fail without your change\./);
  }
});
