// The /retro skill's gatherer (#830): numbers from code, from a temp git repo, saved gh output and insights records.
// No network and no model: the fake claude and codex on PATH log any call, and the quiet scope must make none.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./child.mjs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fake, put, safeEnv, tmp } from "./helpers.mjs";
import { parseActions } from "../../.agents/skills/retro/scripts/retro-sources.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SKILL = join(REPO, ".agents/skills/retro");
const GATHER = join(SKILL, "scripts/retro-gather.mjs");
const WRITER = join(REPO, ".agents/skills/coordinate/scripts/insights.mjs");
const skill = (name) => readFileSync(join(REPO, `.agents/skills/${name}/SKILL.md`), "utf8");
const SHA = "a".repeat(40);
const NOW = "2026-11-29T00:00:00Z";
const GIT_ENV = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

const git = (dir, args, at) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
  cwd: dir, encoding: "utf8", env: safeEnv({ ...GIT_ENV, ...(at ? { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } : {}) }),
});

/** A fake claude and codex that log a call, as the only ones a child may see. Returns the log's path. */
function modelWatch() {
  const bin = tmp("onrails-retro-bin-");
  const log = join(bin, "calls.log");
  for (const name of ["claude", "codex"]) fake(bin, name, `#!/bin/sh\necho "${name} $@" >> "${log}"\nexit 1\n`);
  return { bin, log };
}

const run = (args, { dir, bin } = {}) => spawnSync(process.execPath, [GATHER, ...args], { cwd: dir, encoding: "utf8", env: safeEnv({}, { bins: bin ? [bin] : [] }) });

/** One insights record through the real writer, at `at`, in the repo `dir`. */
const record = (dir, at, kind, ...fields) => execFileSync(process.execPath, [WRITER, "write", kind, ...fields], { cwd: dir, encoding: "utf8", env: safeEnv({ ONRAILS_NOW: at, ...GIT_ENV }) });

const pr = (number, title, createdAt, mergedAt, closedAt = mergedAt, additions = 10, deletions = 0) => ({ number, title, createdAt, mergedAt, closedAt, additions, deletions });
const label = (name) => ({ labels: [{ name }] });

/** The window 2026-11-28 (UTC): three commits, two merges, one open pull request, one closed unmerged, and the records. */
function busyRepo() {
  const dir = tmp("onrails-retro-repo-");
  git(dir, ["init", "-q"]);
  for (const [n, at] of [[0, "2026-11-27T22:00:00Z"], [1, "2026-11-28T09:00:00Z"], [2, "2026-11-28T10:00:00Z"], [3, "2026-11-28T14:00:00Z"]]) {
    writeFileSync(join(dir, `f${n}.txt`), `${n}\n`);
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", `change ${n} (#${10 + n})`], at);
  }
  record(dir, "2026-11-27T23:00:00.000Z", "review", "pr=9", `sha=${SHA}`, "round=1", "verdict=changes", "must=1", "nice=0"); // before the window
  record(dir, "2026-11-28T10:30:00.000Z", "review", "pr=10", `sha=${SHA}`, "round=1", "verdict=changes", "must=2", "nice=0");
  record(dir, "2026-11-28T10:30:00.000Z", "job", "pr=10", `sha=${SHA}`, "job=review-code", "outcome=fail", "send_back=review-must");
  record(dir, "2026-11-28T11:00:00.000Z", "fix-round", "pr=10", "round=1", "fixed=2");
  record(dir, "2026-11-28T11:30:00.000Z", "review", "pr=10", `sha=${SHA}`, "round=2", "verdict=pass", "must=0", "nice=1");
  record(dir, "2026-11-28T12:00:00.000Z", "check", "pr=11", `sha=${SHA}`, "state=failure", "failed_step=cd cli && npm test", 'commands=[{"name":"cd cli && npm test","result":"fail","seconds":9}]');
  record(dir, "2026-11-28T12:10:00.000Z", "job", "pr=11", `sha=${SHA}`, "job=build", "outcome=finished", "started=2026-11-28T11:40:00Z");
  const prs = join(dir, "prs.json");
  writeFileSync(prs, JSON.stringify([
    pr(10, "Add the list", "2026-11-28T08:00:00Z", "2026-11-28T10:00:00Z", undefined, 100, 20),
    pr(11, "Add the tick", "2026-11-28T09:00:00Z", "2026-11-28T13:00:00Z"),
    pr(12, "Still open", "2026-11-28T20:00:00Z", null, null),
    pr(13, "Dropped", "2026-11-20T08:00:00Z", null, "2026-11-28T15:00:00Z"),
    pr(9, "Old", "2026-11-19T08:00:00Z", "2026-11-20T08:00:00Z"),
  ]));
  const issues = join(dir, "issues.json");
  writeFileSync(issues, JSON.stringify([
    { number: 20, title: "Pick a name", createdAt: "2026-11-28T09:00:00Z", closedAt: null, state: "OPEN", ...label("needs-human") },
    { number: 21, title: "Old question", createdAt: "2026-11-20T09:00:00Z", closedAt: "2026-11-28T12:00:00Z", state: "CLOSED", ...label("needs-human") },
    { number: 22, title: "Plain bug", createdAt: "2026-11-28T09:00:00Z", closedAt: null, state: "OPEN", labels: [] },
  ]));
  return { dir, prs, issues };
}

test("AC-830-1: WHEN the gatherer reads a scope with merges, reviews, send-backs, a failed check and needs-human items THEN each number is printed with its source", () => {
  const { dir, prs, issues } = busyRepo();
  const out = run(["--scope", "window-1d", "--since", "1d", "--now", NOW, "--prs", prs, "--issues", issues, "--dir", dir]);
  assert.equal(out.status, 0, out.stderr);
  const text = out.stdout;
  assert.match(text, /^retro numbers · window-1d, 2026-11-28 00:00 to 2026-11-29 00:00 UTC$/m);
  assert.match(text, /^commits: 3 \[git log\]$/m); // the commit before the window is left out
  assert.match(text, /^merged pull requests: 2, median 3 h from open to merge \[prs file\]$/m); // 2 h and 4 h
  assert.match(text, /^ {2}#10 Add the list · merged 2026-11-28 10:00 · 2 h · 120 lines$/m);
  assert.match(text, /^opened, not merged: 1 · closed without merging: 1 \[prs file\]$/m);
  assert.match(text, /^insights records: 6 · jobs ended: 2 \(build 1, review-code 1\), 1 timed, 30 min in total \[docs\/insights\]$/m); // the record before the window is left out
  assert.match(text, /^reviews: 2 \(1 pass, 1 changes\) \[docs\/insights\]$/m);
  assert.match(text, /^ {2}#10 round 1, 2 must-fix \[docs\/insights\/2026-11-28\/\d{4}-review-10-[0-9a-f]{6}\.json\]$/m);
  assert.match(text, /^send-backs: 2 \(checks 1, review-must 1\)$/m);
  assert.match(text, /^ {2}review-must · #10 \[docs\/insights\/2026-11-28\/\d{4}-job-10-[0-9a-f]{6}\.json\]$/m);
  assert.match(text, /^fix rounds: 1$/m);
  assert.match(text, /^ {2}#10 round 1, 2 fixed \[/m);
  assert.match(text, /^failed checks: 1$/m);
  assert.match(text, /^ {2}#11 failed at "cd cli && npm test" \[/m);
  assert.match(text, /^needs-human: 1 opened, 1 closed, 1 open now \[issues file\]$/m);
  assert.match(text, /^ {2}#20 opened: Pick a name$/m);
  assert.match(text, /^ {2}#21 closed: Old question$/m);
  assert.match(text, /^previous retro: none$/m);
  const json = JSON.parse(run(["--scope", "window-1d", "--since", "1d", "--now", NOW, "--prs", prs, "--issues", issues, "--dir", dir, "--json"]).stdout);
  assert.equal(json.quiet, false);
  assert.equal(json.insights.sendBacks.length, 2);
  assert.equal(json.pulls.merged.length, 2);
});

test("AC-830-2: WHEN a scope holds nothing THEN the gatherer prints nothing to retro, exits 0, writes no file and calls no model", () => {
  const dir = tmp("onrails-retro-quiet-");
  git(dir, ["init", "-q"]);
  writeFileSync(join(dir, "a.txt"), "a\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "old"], "2026-11-01T09:00:00Z");
  const { bin, log } = modelWatch();
  const empty = join(dir, "empty.json");
  writeFileSync(empty, "[]");
  const out = run(["--scope", "window-4h", "--since", "4h", "--now", NOW, "--prs", empty, "--issues", empty, "--dir", dir], { bin });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^nothing to retro: window-4h, 2026-11-28 20:00 to 2026-11-29 00:00 UTC\./);
  assert.equal(out.stdout.trim().split("\n").length, 1, "one line");
  assert.equal(existsSync(join(dir, "docs")), false, "no file written");
  assert.equal(existsSync(log), false, "no model was started");
  const bare = run(["--scope", "window-4h", "--since", "4h", "--now", NOW, "--dir", dir], { bin });
  assert.match(bare.stdout, /^nothing to retro/, "no gh lists given: still quiet");
  assert.equal(JSON.parse(run(["--scope", "w", "--since", "4h", "--now", NOW, "--dir", dir, "--json"]).stdout).quiet, true);
});

test("AC-830-3: WHEN an earlier retro has an Actions table THEN the gatherer lists each action with the state of the issues it names", () => {
  const { dir, prs, issues } = busyRepo();
  put(dir, "docs/retros/2026-11-27-window-1d.md", [
    "# Retro", "", "## Actions", "",
    "| Finding | Action | Owner | Check on a future run | Link |", "|---|---|---|---|---|",
    "| Size send-backs | project: split big issues | loop | size send-backs: 0 | #21 |",
    "| Slow review | kit: add a step | skill | median review under 1 h | kit draft |",
    "", "## Next time", "", "| not | an | action | row |",
  ].join("\n"));
  put(dir, "docs/retros/2026-11-29-window-1d.md", "# This run's own file, skipped\n\n## Actions\n\n| Finding | Action | Owner | Check | Link |\n|---|---|---|---|---|\n| x | project: y | z | w | #22 |\n");
  const out = run(["--scope", "window-1d", "--since", "1d", "--now", NOW, "--prs", prs, "--issues", issues, "--dir", dir]);
  assert.match(out.stdout, /^previous retro: docs\/retros\/2026-11-27-window-1d\.md, 2 actions$/m);
  assert.match(out.stdout, /^ {2}project: split big issues · owner loop · check: size send-backs: 0 · #21 closed$/m);
  assert.match(out.stdout, /^ {2}kit: add a step · owner skill · check: median review under 1 h · no issue named$/m);
});

test("AC-830-4: WHEN a session log is given THEN the owner's messages are saved once and the turns and tool calls are counted", () => {
  const dir = tmp("onrails-retro-thread-");
  const log = join(dir, "session.jsonl");
  const rows = [
    { type: "user", timestamp: "2026-11-28T20:00:00Z", message: { role: "user", content: "Build the list page." } },
    { type: "assistant", timestamp: "2026-11-28T20:01:00Z", message: { role: "assistant", content: [{ type: "text", text: "On it." }, { type: "tool_use", name: "Bash" }] } },
    { type: "user", timestamp: "2026-11-28T20:02:00Z", message: { role: "user", content: [{ type: "tool_result", content: "ok" }] } },
    { type: "response_item", timestamp: "2026-11-28T21:00:00Z", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "No, keep the old header." }] } },
    { type: "response_item", timestamp: "2026-11-28T21:05:00Z", payload: { type: "function_call", name: "shell" } },
  ];
  writeFileSync(log, rows.map((r) => JSON.stringify(r)).join("\n") + "\n{torn");
  const owners = join(dir, "owner.md");
  const out = run(["--scope", "thread", "--transcript", log, "--owners-out", owners, "--now", "2026-11-28T22:00:00Z", "--dir", dir]);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^retro numbers · thread, 2026-11-28 20:00 to 2026-11-28 22:00 UTC$/m); // the window starts at the log's first time
  assert.match(out.stdout, /^transcript: 3 turns, 2 owner messages, 2 tool calls \[transcript file\]$/m);
  assert.equal(readFileSync(owners, "utf8"), "## 1\nBuild the list page.\n\n## 2\nNo, keep the old header.\n");
  assert.match(run(["--scope", "thread", "--transcript", join(dir, "nope.jsonl")]).stderr, /No file at /);
});

test("AC-830-5: WHEN the gatherer gets a bad argument THEN it prints the usage and exits 2", () => {
  for (const args of [[], ["--scope", "Bad Name"], ["--scope", "w", "--since", "yesterday-ish"], ["--scope", "w", "--since", "1d", "--until", "2000-01-01"], ["--scope", "w", "--bogus"], ["--scope", "w", "--prs", "/nope/prs.json"]]) {
    const out = run(args);
    assert.equal(out.status, 2, args.join(" "));
    assert.ok(out.stderr.length > 0, args.join(" "));
  }
});

test("AC-830-6: WHEN the back and afk skills are read THEN each calls /retro and the method, gatherer and template live in retro", () => {
  const retro = skill("retro");
  assert.match(retro, /^name: retro$/m);
  for (const step of ["Set the scope and the owner's acceptance condition", "rebuild the outcome from the record", "Pick the one moment worth explaining", "One action per finding", "Check the previous retro"]) {
    assert.match(retro, new RegExp(step, "i"), step);
  }
  assert.match(retro, /Inference:/);
  assert.match(retro, /retro-gather\.mjs/);
  assert.match(retro, /docs\/retros\/<date>-<scope>\.md/);
  assert.match(retro, /nothing to retro/);
  for (const name of ["back", "afk"]) assert.match(skill(name), /`\/retro`/, `${name} calls /retro`);
  assert.doesNotMatch(skill("afk"), /the "Retro" section in `back`/, "afk no longer points at back's retro");
  assert.doesNotMatch(skill("back"), /Ask three questions|Keep at most 5 findings|Read the record, not your memory/, "back no longer holds the method");
  assert.equal(readFileSync(join(REPO, ".claude/skills/retro/SKILL.md"), "utf8"), retro, "the synced copy matches");
});

test("AC-830-7: WHEN the template's Actions table is read THEN its columns are the ones the gatherer parses", () => {
  const template = readFileSync(join(SKILL, "templates/retro.md"), "utf8");
  assert.match(template, /^\| Finding \| Action \| Owner \| Check on a future run \| Link \|$/m);
  const filled = template.replace("| #<n> |", "| #830, #831 |");
  const [action] = parseActions(filled);
  assert.equal(action.finding, "<finding>");
  assert.deepEqual(action.refs, [830, 831]);
});
