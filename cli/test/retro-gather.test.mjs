// The /retro skill's gatherer (#830): numbers from code, from a temp git repo, saved gh output and insights records.
// No network and no model: the fake claude and codex on PATH log any call, and the quiet scope must make none.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./child.mjs";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fake, put, tmp } from "./helpers.mjs";
import { remoteFixture, retroEnv } from "./retro-gather-fixture.mjs";
import { flat, parseActions } from "../../.agents/skills/retro/scripts/retro-sources.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SKILL = join(REPO, ".agents/skills/retro");
const GATHER = join(SKILL, "scripts/retro-gather.mjs");
const WRITER = join(REPO, ".agents/skills/coordinate/scripts/insights.mjs");
const skill = (name) => readFileSync(join(REPO, `.agents/skills/${name}/SKILL.md`), "utf8");
const SHA = "a".repeat(40);
const NOW = "2026-11-29T00:00:00Z";
const git = (dir, args, at) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
  cwd: dir, encoding: "utf8", env: retroEnv(at ? { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } : {}),
});

/** A fake claude and codex that log a call, as the only ones a child may see. Returns the log's path. */
function modelWatch() {
  const bin = tmp("onrails-retro-bin-");
  const log = join(bin, "calls.log");
  for (const name of ["claude", "codex"]) fake(bin, name, `#!/bin/sh\necho "${name} $@" >> "${log}"\nexit 1\n`);
  return { bin, log };
}

const run = (args, { dir, bin } = {}) => spawnSync(process.execPath, [GATHER, ...args], { cwd: dir, encoding: "utf8", env: retroEnv({ ONRAILS_TRUSTED_ACCOUNTS: "owner" }, { bins: bin ? [bin] : [] }) });

/** One insights record through the real writer, at `at`, in the repo `dir`. */
const record = (dir, at, kind, ...fields) => execFileSync(process.execPath, [WRITER, "write", kind, ...fields], { cwd: dir, encoding: "utf8", env: retroEnv({ ONRAILS_NOW: at }) });

const pr = (number, title, createdAt, mergedAt, closedAt = mergedAt, additions = 10, deletions = 0) => ({ number, user: { login: "owner" }, editor: null, lastEditedAt: null, title, createdAt, mergedAt, closedAt, additions, deletions });
const label = (name) => ({ author: { login: "owner" }, editor: null, lastEditedAt: null, labels: [{ name }] });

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

// #856: the gatherer reads untrusted files, so each bad input is skipped with a note or fails closed, never reads outside the repo.
const runFast = (args, dir) => spawnSync(process.execPath, [GATHER, ...args], { cwd: dir, encoding: "utf8", timeout: 15000, env: retroEnv({}) });
const WINDOW = ["--since", "1d", "--now", NOW];
const posix = { skip: process.platform === "win32" ? "named pipes and symlinks need POSIX" : false };

test("AC-856-1: WHEN a session log, a records file or a gh list holds a null THEN it is skipped and the gatherer still prints", () => {
  const { dir, prs, issues } = busyRepo();
  put(dir, "docs/insights/2026-11-28/0000-null.json", "null");
  writeFileSync(prs, JSON.stringify([null, 7, pr(10, "Add the list", "2026-11-28T08:00:00Z", "2026-11-28T10:00:00Z")]));
  writeFileSync(issues, JSON.stringify([null, { number: 20, title: "Pick a name", createdAt: "2026-11-28T09:00:00Z", state: "OPEN", ...label("needs-human") }]));
  const log = join(dir, "session.jsonl");
  writeFileSync(log, ["null", "5", '"text"', JSON.stringify({ type: "user", timestamp: "2026-11-28T20:00:00Z", message: null, payload: null, content: "Keep going." })].join("\n") + "\n");
  const out = run(["--scope", "w", ...WINDOW, "--prs", prs, "--issues", issues, "--transcript", log, "--dir", dir]);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^merged pull requests: 1,/m);
  assert.match(out.stdout, /^needs-human: 1 opened, 0 closed, 1 open now/m);
  assert.match(out.stdout, /^transcript: 1 turns, 1 owner messages, 0 tool calls/m);
  assert.match(out.stdout, /^skipped: 1 files in docs\/insights that are not records$/m);
});

test("AC-856-2: WHEN an issue's labels are plain strings, one string or hold odd items THEN they are read without error", () => {
  const dir = tmp("onrails-retro-labels-");
  git(dir, ["init", "-q"]);
  const issues = join(dir, "issues.json");
  const open = (number, labels) => ({ number, title: `Issue ${number}`, createdAt: "2026-11-28T09:00:00Z", closedAt: null, state: "OPEN", labels });
  writeFileSync(issues, JSON.stringify([open(1, ["needs-human"]), open(2, "needs-human"), open(3, [null, 5, {}, { name: "needs-human" }]), open(4, null), open(5, ["bug"])]));
  const out = run(["--scope", "w", ...WINDOW, "--issues", issues, "--dir", dir]);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^needs-human: 3 opened, 0 closed, 3 open now/m);
});

test("AC-856-3: WHEN docs/insights or docs/retros holds a named pipe or a link out of the repo THEN it is not opened and a note says so", posix, () => {
  const { dir, prs, issues } = busyRepo();
  const outside = tmp("onrails-retro-outside-");
  git(outside, ["init", "-q"]);
  record(outside, "2026-11-28T10:30:00.000Z", "review", "pr=77", `sha=${SHA}`, "round=1", "verdict=changes", "must=1", "nice=0");
  const secret = join(outside, "docs/insights/2026-11-28", readdirSync(join(outside, "docs/insights/2026-11-28"))[0]);
  const day = join(dir, "docs/insights/2026-11-28");
  execFileSync("mkfifo", [join(day, "0001-pipe.json")], { env: retroEnv({}) });
  symlinkSync(secret, join(day, "0002-link.json"));
  symlinkSync(join(outside, "docs/insights/2026-11-28"), join(dir, "docs/insights/2026-11-26"));
  put(dir, "docs/retros/2026-11-26-old.md", "# Old\n\n## Actions\n\n| Finding | Action | Owner | Check | Link |\n|---|---|---|---|---|\n| a | project: keep | me | c | #21 |\n");
  execFileSync("mkfifo", [join(dir, "docs/retros/2026-11-27-pipe.md")], { env: retroEnv({}) });
  const out = runFast(["--scope", "w", ...WINDOW, "--prs", prs, "--issues", issues, "--dir", dir], dir);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^insights records: 6 /m, "the link out of the repo is not counted");
  assert.doesNotMatch(out.stdout, /#77/);
  assert.match(out.stdout, /^skipped: 4 entries in docs\/insights or docs\/retros that are named pipes or links leaving the repo \(not opened\)$/m);
  assert.match(out.stdout, /^previous retro: docs\/retros\/2026-11-26-old\.md, 1 actions$/m, "the next readable retro stands in");
  const log = join(dir, "pipe.jsonl");
  execFileSync("mkfifo", [log], { env: retroEnv({}) });
  const refused = runFast(["--scope", "w", "--transcript", log, "--dir", dir], dir);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /not a regular file/);
});

test("AC-856-4: WHEN a title, a note or an owner message holds a newline THEN it is one line in the table row and the one-line fact", () => {
  const { dir, prs, issues } = busyRepo();
  writeFileSync(prs, JSON.stringify([pr(10, "Add the\nlist\r\n| fake | row |", "2026-11-28T08:00:00Z", "2026-11-28T10:00:00Z")]));
  writeFileSync(issues, JSON.stringify([{ number: 20, title: "Pick a\nname\u2028now", createdAt: "2026-11-28T09:00:00Z", state: "OPEN", ...label("needs-human") }]));
  put(dir, "docs/retros/2026-11-27-w.md", "# R\n\n## Actions\n\n| Finding | Action | Owner | Check | Link |\n|---|---|---|---|---|\n| a | project: split\u2028big | me | c | #20 |\n");
  const log = join(dir, "session.jsonl");
  writeFileSync(log, JSON.stringify({ type: "user", timestamp: "2026-11-28T20:00:00Z", message: { role: "user", content: "line one\n## 9\nline two" } }) + "\n");
  const owners = join(dir, "owners.md");
  const args = ["--scope", "w", ...WINDOW, "--prs", prs, "--issues", issues, "--transcript", log, "--owners-out", owners, "--dir", dir];
  const out = run(args);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^ {2}#10 Add the list \| fake \| row \| · merged /m);
  assert.match(out.stdout, /^ {2}#20 opened: Pick a name now$/m);
  assert.match(out.stdout, /^ {2}project: split big · owner me /m);
  assert.equal(readFileSync(owners, "utf8"), "## 1\nline one ## 9 line two\n");
  const json = JSON.parse(run([...args, "--json"]).stdout);
  assert.equal(json.pulls.merged[0].title, "Add the list | fake | row |");
});

test("AC-856-5: WHEN --since has no unit THEN the gatherer exits 2 with a plain message and does not guess", () => {
  const dir = tmp("onrails-retro-since-");
  for (const since of ["5", "0", "2026"]) {
    const out = run(["--scope", "w", "--since", since, "--now", NOW, "--dir", dir]);
    assert.equal(out.status, 2, since);
    assert.match(out.stderr, new RegExp(`--since ${since} has no unit: write ${since}h \\(hours\\), ${since}d \\(days\\) or ${since}w \\(weeks\\)`));
    assert.equal(out.stdout, "");
  }
  for (const since of ["5h", "5d", "1w"]) assert.equal(run(["--scope", "w", "--since", since, "--now", NOW, "--dir", dir]).status, 0, since);
});

test("AC-856-6: WHEN a gh list does not parse THEN the error names the file and the line and shows none of its content", () => {
  const dir = tmp("onrails-retro-badjson-");
  const bad = join(dir, "prs.json");
  writeFileSync(bad, '[\n{"number": 1},\n{"title": TOPSECRET-VALUE, "x": 2}\n]\n');
  const out = run(["--scope", "w", ...WINDOW, "--prs", bad, "--dir", dir]);
  assert.equal(out.status, 2);
  assert.ok(out.stderr.includes(bad), "names the file");
  assert.match(out.stderr, /line 3\b/);
  assert.doesNotMatch(out.stderr, /TOPSECRET|number/);
  writeFileSync(bad, '[\n{"number": 1},\n');
  assert.match(run(["--scope", "w", ...WINDOW, "--prs", bad, "--dir", dir]).stderr, /line 3\b/, "a list cut off at the end names the last line");
});

test("AC-856-7: WHEN the CHANGELOG names the /retro tests THEN the range matches the suite's AC-830-1 to AC-830-7", () => {
  const changelog = readFileSync(join(REPO, "CHANGELOG.md"), "utf8");
  const suite = readFileSync(fileURLToPath(import.meta.url), "utf8");
  const last = Math.max(...[...suite.matchAll(/^test\("AC-830-(\d+):/gm)].map((m) => Number(m[1])));
  assert.equal(last, 7);
  assert.match(changelog, /Tests `AC-830-1` to `AC-830-7`\./);
  assert.doesNotMatch(changelog, /`AC-830-1` to `AC-830-6`/);
});

const GUESSED = ["5 ", " 5", "+5", "-5", "5 d", "Jan 1 2026", "2026/01/02", "12/25/2026", "2026-02-31", "2026-11-28 12:00", "now", "1e3h"];

test("AC-868-1: WHEN --since is anything but <n>h|d|w, today, week or a full ISO date or time THEN the gatherer exits 2 and does not let Date.parse guess", () => {
  const dir = tmp("onrails-retro-strict-since-");
  for (const since of GUESSED) {
    const out = run(["--scope", "w", "--since", since, "--now", NOW, "--dir", dir]);
    assert.equal(out.status, 2, JSON.stringify(since));
    assert.equal(out.stdout, "", JSON.stringify(since));
  }
  for (const since of ["5h", "5d", "1w", "today", "week", "2026-11-28", "2026-11-28T12:00Z", "2026-11-28T12:00:00Z", "2026-11-28T12:00:00.5+02:00", "2026-11-28T12:00:00-0500"]) {
    assert.equal(run(["--scope", "w", "--since", since, "--now", "2026-11-29T12:00:00Z", "--dir", dir]).status, 0, since);
  }
});

test("AC-868-2: WHEN --until or --now is a guessed time THEN the gatherer exits 2, and a full ISO time still passes", () => {
  const dir = tmp("onrails-retro-strict-until-");
  const early = ["--since", "2000-01-01T00:00:00Z"]; // a guessed May 2001 would make a real window, so only the strict parse can refuse it
  for (const bad of GUESSED) {
    const until = run(["--scope", "w", ...early, "--until", bad, "--now", NOW, "--dir", dir]);
    assert.equal(until.status, 2, `--until ${JSON.stringify(bad)}`);
    const now = run(["--scope", "w", ...early, "--now", bad, "--dir", dir]);
    assert.equal(now.status, 2, `--now ${JSON.stringify(bad)}`);
  }
  for (const good of ["2026-11-28", "2026-11-28T12:00:00Z", "2026-11-28T12:00:00+02:00"]) {
    assert.equal(run(["--scope", "w", ...early, "--until", good, "--now", NOW, "--dir", dir]).status, 0, `--until ${good}`);
    assert.equal(run(["--scope", "w", ...early, "--now", good, "--dir", dir]).status, 0, `--now ${good}`);
  }
});

test("AC-868-3: WHEN a title or note holds a vertical tab or a form feed THEN flat() turns it into a space like any line break", () => {
  assert.equal(flat("a\u000Bb\u000Cc"), "a b c");
  assert.equal(flat("a \u000B\u000C b"), "a b");
  assert.equal(flat("a\r\nb c"), "a b c");
  const dir = tmp("onrails-retro-flat-");
  mkdirSync(join(dir, ".onrails")); // a folder trust.mjs can tell is a project, so the approvals in the environment count
  const prs = join(dir, "prs.json");
  writeFileSync(prs, JSON.stringify([pr(7, "Add\u000Bthe\u000Clist", "2026-11-28T08:00:00Z", "2026-11-28T09:00:00Z")]));
  const json = JSON.parse(run(["--scope", "w", ...WINDOW, "--prs", prs, "--dir", dir, "--json"]).stdout);
  assert.equal(json.pulls.merged[0].title, "Add the list");
});

test("AC-868-4: WHEN a large gh list does not parse THEN the error still names the right line, in linear time", () => {
  const dir = tmp("onrails-retro-badline-");
  const bad = join(dir, "prs.json");
  const rows = 100000;
  writeFileSync(bad, `[\n${'{"number": 1},\n'.repeat(rows)}{"title": TOPSECRET-VALUE},\n{"number": 2}\n]\n`);
  const started = Date.now();
  const out = runFast(["--scope", "w", ...WINDOW, "--prs", bad, "--dir", dir], dir);
  assert.equal(out.status, 2, "finished inside the timeout");
  assert.ok(Date.now() - started < 10000, "linear, not quadratic");
  assert.match(out.stderr, new RegExp(`line ${rows + 2}\\b`));
  assert.doesNotMatch(out.stderr, /TOPSECRET/);
  writeFileSync(bad, '[\n{"number": 1},\n{"number": 2}\n');
  assert.match(runFast(["--scope", "w", ...WINDOW, "--prs", bad, "--dir", dir], dir).stderr, /line 4\b/, "cut off at the end: the last line");
  writeFileSync(bad, '[\n{"number": 1}\n,,\n]');
  assert.match(runFast(["--scope", "w", ...WINDOW, "--prs", bad, "--dir", dir], dir).stderr, /line 3\b/);
});

test("AC-886-1: WHEN --until is empty (\"\" or --until=) THEN the gatherer exits 2 with a plain message, as --since \"\" does", () => {
  const dir = tmp("onrails-retro-empty-until-");
  const early = ["--since", "2000-01-01T00:00:00Z", "--now", NOW, "--dir", dir];
  assert.equal(run(["--scope", "w", "--since", "", "--now", NOW, "--dir", dir]).status, 2, "--since \"\" is the model");
  for (const args of [["--until", ""], ["--until="]]) {
    const out = run(["--scope", "w", ...early, ...args]);
    assert.equal(out.status, 2, JSON.stringify(args));
    assert.equal(out.stdout, "", JSON.stringify(args));
    assert.match(out.stderr, /--until/, JSON.stringify(args));
  }
});

test("AC-886-2: WHEN --now is empty (\"\" or --now=) THEN the gatherer exits 2 with a plain message, and does not fall back to the current time", () => {
  const dir = tmp("onrails-retro-empty-now-");
  for (const args of [["--now", ""], ["--now="]]) {
    const out = run(["--scope", "w", "--since", "2000-01-01T00:00:00Z", ...args, "--dir", dir]);
    assert.equal(out.status, 2, JSON.stringify(args));
    assert.equal(out.stdout, "", JSON.stringify(args));
    assert.match(out.stderr, /--now/, JSON.stringify(args));
  }
});

test("AC-886-3: WHEN a year before 0100 is typed THEN the leap-day check uses that year, not 1900 plus it", () => {
  const dir = tmp("onrails-retro-year0-");
  const at = (t) => run(["--scope", "w", "--since", "0000-01-01", "--until", t, "--now", NOW, "--dir", dir]).status;
  assert.equal(at("0000-02-29"), 0, "year 0 is a leap year");
  assert.equal(at("0004-02-29"), 0);
  assert.equal(at("0001-02-29"), 2, "year 1 is not");
});

test("AC-1178-1: WHEN the local branch is behind origin's default branch THEN the gatherer counts origin's commits and reports how far behind", () => {
  for (const branch of ["main", "release/trunk"]) {
    const { dir, seed, gitIn, publish, runGather, commit } = remoteFixture(branch);
    const base = gitIn(dir, "rev-parse", "HEAD");
    commit(seed, "2026-11-27T12:00:00Z", "remote commit before the window");
    commit(seed, "2026-11-28T09:00:00Z", "first remote commit");
    commit(seed, "2026-11-28T10:00:00Z", "second remote commit");
    publish();

    const plain = runGather();
    assert.equal(plain.status, 0, plain.stderr);
    assert.equal(plain.stderr, "");
    assert.match(plain.stdout, /^commits: 2 \[git log\]$/m);
    assert.match(plain.stdout, /^warning: .*behind by 3\b/m);
    const json = runGather("--json");
    assert.equal(json.status, 0, json.stderr);
    const data = JSON.parse(json.stdout);
    assert.equal(data.behind, 3);
    assert.deepEqual(data.commits.map((c) => c.subject), ["second remote commit", "first remote commit"]);
    assert.equal(gitIn(dir, "rev-parse", "HEAD"), base);
  }
});

test("AC-1178-2: WHEN merged PRs in the window have no review records THEN the gatherer reports how many", () => {
  const { dir, runGather, writeRecord } = remoteFixture();
  const opened = "2026-11-27T09:00:00Z";
  const merged = "2026-11-28T09:00:00Z";
  const prs = join(dir, "prs.json");
  writeFileSync(prs, JSON.stringify([
    pr(10, "Reviewed before the window", opened, merged),
    pr(11, "Missing review", opened, merged),
    pr(12, "Build record only", opened, merged),
    pr(13, "Still open", opened, null),
    pr(14, "Merged before the window", opened, "2026-11-27T22:00:00Z"),
  ]));
  writeRecord("2026-11-27T11:00:00.000Z", "review", "pr=10", `sha=${SHA}`, "round=1", "verdict=pass", "must=0", "nice=0");
  writeRecord("2026-11-28T08:00:00.000Z", "job", "pr=12", "job=build", "outcome=finished");

  const plain = runGather("--prs", prs);
  assert.equal(plain.status, 0, plain.stderr);
  assert.match(plain.stdout, /^warning: records not landed: 2 PRs$/m);
  assert.match(plain.stdout, /^reviews: 0 \(/m);
  const json = runGather("--prs", prs, "--json");
  assert.equal(json.status, 0, json.stderr);
  assert.equal(JSON.parse(json.stdout).recordsNotLanded, 2);
});

test("AC-1178-3: WHEN origin is missing or unreachable THEN one warning is printed and the gatherer reports local counts", () => {
  const { dir, seed, gitIn, publish, runGather, commit } = remoteFixture();
  commit(seed, "2026-11-28T09:00:00Z", "cached remote commit");
  publish();
  gitIn(dir, "fetch", "--quiet", "origin");
  commit(dir, "2026-11-28T10:00:00Z", "local commit");

  gitIn(dir, "remote", "set-url", "origin", join(dir, "missing.git"));
  for (const reason of ["unreachable origin", "no origin"]) {
    const plain = runGather();
    assert.equal(plain.status, 0, reason);
    assert.match(plain.stderr, /^warning: .*fetch.*origin.*\n$/);
    assert.match(plain.stdout, /^commits: 1 \[git log\]$/m);
    assert.doesNotMatch(plain.stdout, /behind by/);
    const json = runGather("--json");
    assert.equal(json.status, 0, reason);
    assert.equal(json.stderr, plain.stderr);
    const data = JSON.parse(json.stdout);
    assert.deepEqual(data.commits.map((c) => c.subject), ["local commit"]);
    assert.equal(data.behind, null);
    if (reason === "unreachable origin") gitIn(dir, "remote", "remove", "origin");
  }
});

test("AC-1178-3: every gatherer launcher ignores an HTTPS origin in the runner's global Git config", (t) => {
  const { dir, seed, commit, publish, runGatherFrom } = remoteFixture();
  commit(seed, "2026-11-28T09:00:00Z", "remote commit");
  publish();
  const globalConfig = join(dir, "runner.gitconfig");
  const systemConfig = join(dir, "runner-system.gitconfig");
  const trace = join(dir, "git-trace.jsonl");
  writeFileSync(globalConfig, '[remote "origin"]\n  url = https://example.invalid/origin.git\n');
  writeFileSync(systemConfig, "");
  const settings = {
    GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_SYSTEM: systemConfig, GIT_CONFIG_NOSYSTEM: "0",
    GIT_ALLOW_PROTOCOL: "file:file", // Keep even an unisolated launcher offline.
    GIT_TRACE2_EVENT: trace, GIT_TRACE2_ENV_VARS: "GIT_CONFIG_GLOBAL,GIT_CONFIG_NOSYSTEM,GIT_ALLOW_PROTOCOL",
  };
  const previous = Object.entries(settings).map(([name]) => [name, process.env[name]]);
  t.after(() => {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  Object.assign(process.env, settings);

  const args = ["--scope", "w", ...WINDOW, "--dir", dir, "--json"];
  const launchers = [() => run(args, { dir }), () => runFast(args, dir), () => runGatherFrom(dir, settings, "--json")];
  for (const launch of launchers) {
    writeFileSync(trace, "");
    const out = launch();
    assert.equal(out.status, 0, out.stderr);
    assert.equal(JSON.parse(out.stdout).behind, 1, "the file origin is fetched");
    const events = readFileSync(trace, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    const env = Object.fromEntries(events.filter((e) => e.event === "def_param").map((e) => [e.param, e.value]));
    assert.equal(env.GIT_ALLOW_PROTOCOL, "file");
    assert.equal(env.GIT_CONFIG_NOSYSTEM, "1");
    assert.equal(readFileSync(env.GIT_CONFIG_GLOBAL, "utf8"), "");
  }
});
