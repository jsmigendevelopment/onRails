// #2041 (decision 2041-1): the organizer's clear is the exception. merge-clear.mjs decides from what REST shows; these
// tests give it fake reads, so they need no gh. merge.test.mjs-style runs of merge.mjs check the wiring.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { execFileSync, spawnSync } from "./child.mjs";
import { copyGitHubTrust, fakeGh, put, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { REPO, SCRIPTS, SHA } from "./insights-land-fakes.mjs";
import {
  clearLine, clearMode, decideClear, exceptionProblems, findClear, issueOf, lanesValue, protectedGroups, unclearedLine,
} from "../../.agents/skills/coordinate/scripts/merge-clear.mjs";
import { coordinateText } from "./coordinate-text.mjs";

const OTHER = "f".repeat(40);
const T0 = "2026-12-13T20:00:00Z";
const comment = (id, body, { login = "owner", edited = false } = {}) =>
  ({ id, user: { login, type: "User" }, body, created_at: T0, updated_at: edited ? "2026-12-13T20:05:00Z" : T0 });
const trusted = (c) => c?.user?.login === "owner";
const PASS = comment(1, `Checks: pass @ ${SHA}\nFence: none`);
const APPROVE = comment(2, `Code review: approve @ ${SHA}\nWeakening review: pass @ ${SHA}`);
const good = { sha: SHA, gate: null, comments: [PASS, APPROVE], prLabels: [], issue: "39", issueLabels: [{ name: "lane:normal" }], paths: ["src/features/lists/api.ts"] };

test("AC-2041-1: WHEN [lanes] merge_clear is unset or off THEN the mode is off; exception is read; anything else is refused", () => {
  assert.equal(clearMode(""), "off");
  assert.equal(clearMode("[lanes]\ncoordination_issue = 1228\n"), "off");
  assert.equal(clearMode('[lanes]\nmerge_clear = "off"\n'), "off");
  assert.equal(clearMode('[lanes]\nmerge_clear = "exception"   # on\n'), "exception");
  assert.equal(clearMode('[other]\nmerge_clear = "exception"\n[lanes]\n'), "off", "only the [lanes] table counts");
  assert.equal(clearMode('\t[ lanes ] # on\r\nmerge_clear = "exception"\r\n'), "exception");
  assert.equal(clearMode('[lanes]\n  [other]\nmerge_clear = "exception"\n'), "off", "an indented table ends [lanes]");
  assert.throws(() => clearMode('[lanes]\nmerge_clear = "always"\n'), /only "exception" or "off"/);
  assert.throws(() => clearMode("[lanes]\nmerge_clear = exception\n"), /can't read/);
  assert.equal(lanesValue("[lanes]\ncoordination_issue = 1228      # note\n", "coordination_issue"), "1228");
  const profile = readFileSync(join(REPO, "docs/profile.toml"), "utf8");
  assert.equal(clearMode(profile), "exception", "this repo turns Rule A on");
  assert.equal(lanesValue(profile, "max_open_prs"), "8", "and Rule B's ceiling");
  const template = readFileSync(join(REPO, ".agents/skills/idea/templates/profile.toml"), "utf8");
  assert.equal(clearMode(template), "off", "a new app's profile leaves it off");
});

test("AC-2041-2: WHEN a trusted, unedited comment's first line is exactly the clear line THEN it clears; edited, outside, other sha or other PR don't", () => {
  const line = clearLine("40", SHA);
  assert.equal(line, `Clear · PR #40 @ ${SHA}`);
  assert.equal(findClear([comment(9, `${line}  \nmore`)], { pr: "40", sha: SHA }, trusted), 9);
  for (const [name, c] of [
    ["edited", comment(9, line, { edited: true })],
    ["outside", comment(9, line, { login: "stranger" })],
    ["other sha", comment(9, clearLine("40", OTHER))],
    ["other PR", comment(9, clearLine("41", SHA))],
    ["not the first line", comment(9, `Note\n${line}`)],
    ["a short sha", comment(9, `Clear · PR #40 @ ${SHA.slice(0, 7)}`)],
    ["a prefix", comment(9, `${line}0`)],
  ]) assert.equal(findClear([c], { pr: "40", sha: SHA }, trusted), null, name);
  assert.equal(unclearedLine("40", SHA), `Merged without clear · PR #40 @ \`${SHA}\` · gate and review passed at this head`);
});

test("AC-2041-3: WHEN there is no clear THEN the exception holds only with all four conditions, and each failure is named", () => {
  assert.deepEqual(exceptionProblems(good, trusted), []);
  const cases = [
    ["gate", { gate: `no trusted, unedited comment starts with Checks: pass @ ${SHA}` }, /^gate: /],
    ["no review", { comments: [PASS] }, /^review: no trusted/],
    ["review edited", { comments: [PASS, comment(2, `Code review: approve @ ${SHA}`, { edited: true })] }, /^review: no trusted/],
    ["review at another head", { comments: [PASS, comment(2, `Code review: approve @ ${OTHER}`)] }, /^review: no trusted/],
    ["changes requested", { comments: [PASS, APPROVE, comment(3, `Code review: request changes @ ${SHA}`)] }, /^review: trusted comment 3 requests changes/],
    ["needs-human on the PR", { prLabels: [{ name: "needs-human" }] }, /^parked: labelled needs-human/],
    ["on-hold on the issue", { issueLabels: [{ name: "lane:normal" }, { name: "on-hold" }] }, /^parked: labelled on-hold/],
    ["size-exception", { prLabels: [{ name: "size-exception" }] }, /^parked: labelled size-exception/],
    ["risky lane", { issueLabels: [{ name: "lane:risky" }] }, /^lane: risky/],
    ["risky on the PR", { prLabels: [{ name: "lane:risky" }] }, /^lane: risky/],
    ["no lane", { issueLabels: [] }, /^lane: issue #39 has no lane:normal or lane:tiny/],
    ["no issue", { issue: null, issueLabels: null }, /^lane: no issue/],
    ["paths unknown", { paths: null }, /^paths: the changed files can't be listed/],
    ["agent instructions", { paths: ["AGENTS.md"] }, /^paths: AGENTS\.md \(agent instructions\)/],
  ];
  for (const [name, over, why] of cases) {
    const problems = exceptionProblems({ ...good, ...over }, trusted);
    assert.equal(problems.length, 1, `${name}: ${problems.join(" | ")}`);
    assert.match(problems[0], why, name);
  }
  assert.deepEqual(exceptionProblems({ ...good, issueLabels: [{ name: "lane:tiny" }] }, trusted), [], "the tiny lane is allowed");
  const outside = exceptionProblems({ ...good, comments: [PASS, comment(2, `Code review: approve @ ${SHA}`, { login: "stranger" })] }, trusted);
  assert.match(outside.join(), /^review: no trusted/, "an outside approval doesn't count");
});

test("AC-2041-4: WHEN a path is in one of Rule A's groups THEN it is protected; ordinary app code isn't", () => {
  const cases = {
    "agent instructions": ["AGENTS.md", "apps/web/CLAUDE.md", ".agents/skills/build/SKILL.md", ".claude/settings.json", ".codex/hooks.json",
      "plugin/skills/idea/SKILL.md", "src/prompts/system.md", "lib/review.prompt.md", "docs/stack.md", "docs/profile.toml"],
    "build pipelines, git hooks or .github": [".github/workflows/ci.yml", ".husky/pre-commit", ".githooks/pre-push", ".gitlab-ci.yml", "lefthook.yml", ".gitattributes"],
    "dependency manifests or lockfiles": ["package.json", "apps/web/package.json", "pnpm-lock.yaml", "go.mod", "go.sum", "Cargo.toml", "Cargo.lock", "requirements.txt",
      ...["npmrc", "yarnrc.yml", "pnpmfile.cjs"].map((name) => "." + name)],
    "release or deploy config": ["RELEASING.md", "CHANGELOG.md", "wrangler.jsonc", "Dockerfile", "fly.toml", "scripts/deploy-test.mjs", "deploy/prod.yml", ".releaserc.json",
      "stacks/tanstack-start/." + "env.example"],
    "security-path code": ["src/auth/session.ts", "src/features/auth/api.ts", "lib/crypto.ts", "src/middleware.ts", "allowed-domains.txt", "SECURITY.md", "src/permissions/check.ts",
      "stacks/tanstack-start/src/lib/clerk-redirects.ts", "stacks/tanstack-start/src/lib/rate-limit-key.ts", "stacks/tanstack-start/src/lib/site-gate.ts",
      "stacks/tanstack-start/src/server/request-guards.ts", "stacks/tanstack-start/src/lib/request-limits.ts", "stacks/tanstack-start/src/server/turnstile.ts",
      "stacks/tanstack-start/scripts/cloudflare/password.ts"],
  };
  for (const [group, paths] of Object.entries(cases)) {
    for (const path of paths) assert.ok(protectedGroups(path).includes(group), `${path} is ${group}: got ${protectedGroups(path)}`);
  }
  for (const path of ["src/features/lists/api.ts", "src/hooks/useList.ts", "cli/src/kit.mjs", "docs/decisions/2041-1.md", "changelog.d/2041.added.md",
    "src/components/Accessibility.tsx", "src/design/tokens.css", "README.md"]) {
    assert.deepEqual(protectedGroups(path), [], path);
  }
  assert.match(exceptionProblems({ ...good, paths: ["src/a.ts", "src/auth-old/x.ts"] }, trusted).join(), /security-path code/);
});

/** decideClear against fake reads: `api` maps a path to its answer, and `calls` logs each path read. */
function decide(api, { coordination } = {}) {
  const calls = [];
  const read = (path) => {
    calls.push(path);
    if (!(path in api)) throw new Error(`gh: Not Found (HTTP 404) ${path}`);
    return api[path];
  };
  let gateRuns = 0;
  const run = decideClear({ pr: "40", repo: "acme/app", sha: SHA, coordination },
    { gh: read, pages: read, trusted, gatePass: async () => (gateRuns++, null) });
  return run.then((answer) => ({ answer, calls, gateRuns }));
}

const reads = (over = {}) => ({
  "repos/acme/app/issues/40/comments?per_page=100": [PASS, APPROVE],
  "repos/acme/app/issues/1228/comments?per_page=100": [],
  "repos/acme/app/pulls/40": { head: { sha: SHA, ref: "feat/39-share" }, labels: [], changed_files: 1 },
  "repos/acme/app/issues/39": { labels: [{ name: "lane:normal" }] },
  "repos/acme/app/pulls/40/files?per_page=100": [{ filename: "src/features/lists/api.ts" }],
  ...over,
});

test("AC-2041-3: WHEN decideClear reads a clear on the coordination issue THEN it clears without the exception's reads", async () => {
  const { answer, calls, gateRuns } = await decide(reads({ "repos/acme/app/issues/1228/comments?per_page=100": [comment(77, clearLine("40", SHA))] }), { coordination: "1228" });
  assert.deepEqual(answer, { clear: 77 });
  assert.equal(gateRuns, 0);
  assert.ok(!calls.some((p) => p.includes("/files")), calls.join("\n"));
});

test("AC-2041-3: WHEN decideClear reads a normal-lane PR that passed at the head THEN the exception holds; a protected file or a moved head refuses", async () => {
  assert.deepEqual((await decide(reads())).answer, { exception: true });
  const agent = await decide(reads({ "repos/acme/app/pulls/40/files?per_page=100": [{ filename: ".agents/skills/coordinate/SKILL.md" }] }));
  assert.match(agent.answer.problems.join(), /agent instructions/);
  const moved = await decide(reads({ "repos/acme/app/pulls/40": { head: { sha: OTHER, ref: "feat/39-share" }, labels: [], changed_files: 1 } }));
  assert.match(moved.answer.problems.join(), /head is f{40}, not c{40}/);
  const short = await decide(reads({ "repos/acme/app/pulls/40": { head: { sha: SHA, ref: "feat/39-share" }, labels: [], changed_files: 2 } }));
  assert.match(short.answer.problems.join(), /can't be listed in full/, "a file list shorter than changed_files proves nothing");
  const bump = await decide(reads({ "repos/acme/app/pulls/40": { head: { sha: SHA, ref: "dependabot/npm/x" }, labels: [], changed_files: 1 } }));
  assert.match(bump.answer.problems.join(), /lane: no issue/);
  const broken = reads();
  delete broken["repos/acme/app/pulls/40/files?per_page=100"];
  await assert.rejects(decide(broken), /Not Found/, "a read that fails throws, so merge.mjs refuses");
  assert.equal(issueOf("fix/12-x"), "12");
  assert.equal(issueOf("chore/12-x"), null);
});

test("AC-2041-4: WHEN an otherwise eligible PR changes the TanStack trusted origins THEN it needs a clear", async () => {
  const filename = "stacks/tanstack-start/src/lib/authorized-parties.ts";
  const { answer } = await decide(reads({ "repos/acme/app/pulls/40/files?per_page=100": [{ filename }] }));
  assert.deepEqual(answer, { problems: ["paths: " + filename + " (security-path code)"] });
});

test("AC-2041-7: WHEN coordinate and automation are read THEN both rules, the lines and the opt-in keys are there, in every copy", () => {
  for (const root of ["", "plugin/cli/kit/files/core/"]) {
    for (const dir of [".agents", ".claude"]) {
      const text = coordinateText(join(root, dir, "skills/coordinate"));
      for (const needle of ["The organizer's clear is the exception", "`Clear · PR #<n> @ <full 40-character sha>`",
        "`Merged without clear · PR #<n> @ <sha> · gate and review passed at this head`", "`[lanes] merge_clear = \"exception\"`",
        "Parked work doesn't hold a slot", "`Parked · PR #<n> · waiting on <who or what>`", "`[lanes] max_open_prs`", "--parked <n,n,...>"]) {
        assert.ok(text.includes(needle), `${root}${dir}: ${needle}`);
      }
      assert.match(readFileSync(join(REPO, root, dir, "skills/automation/SKILL.md"), "utf8"), /\[lanes\] max_open_prs/);
    }
  }
});

/** A copy of the coordinate and ask scripts in a temp folder, a fake missing-records.mjs that passes, and `profile`. */
function mergeRun(answers, profile) {
  const dir = tmp("onrails-merge-clear-");
  // #2330: merge.mjs reads main's red marker from the shared Git folder, and refuses without one.
  execFileSync("git", ["init", "-q"], { cwd: dir, env: safeEnv() });
  const scripts = join(dir, SCRIPTS);
  for (const name of readdirSync(join(REPO, SCRIPTS)).filter((f) => f.endsWith(".mjs"))) {
    put(dir, `${SCRIPTS}/${name}`, readFileSync(join(REPO, SCRIPTS, name), "utf8"));
  }
  copyGitHubTrust(dir);
  const toml = ".agents/skills/research/scripts/prose-toml.mjs";
  put(dir, toml, readFileSync(join(REPO, toml), "utf8"));
  put(dir, `${SCRIPTS}/missing-records.mjs`, "process.exitCode = 0;\n");
  rmSync(join(scripts, "insights.mjs")); // no land --verify here: the code path
  // #2457: these runs cover the opt-in checks gate, so each profile ends by turning it on.
  if (profile !== undefined) put(dir, "docs/profile.toml", `${profile}\n[gates]\nmode = "gate"\n`);
  const gh = fakeGh(tmp("onrails-merge-clear-gh-"), answers, {}, { cwd: dir });
  const r = spawnSync(process.execPath, [join(scripts, "merge.mjs"), "40", "--repo", "acme/app", "--sha", SHA], { cwd: dir, encoding: "utf8", env: gh.env });
  return { ...r, out: r.stdout + r.stderr, calls: gh.calls().split("\n").filter(Boolean) };
}

const TREE = "e".repeat(40);
const restAnswers = (over = {}) => ({
  "repos/acme/app": { owner: { login: "owner" }, default_branch: "main" },
  "repos/acme/app/issues/40/comments": [PASS, APPROVE],
  "repos/acme/app/issues/1228/comments": [],
  "repos/acme/app/pulls/40": { head: { sha: SHA, ref: "feat/39-share" }, labels: [], changed_files: 1 },
  "repos/acme/app/issues/39": { labels: [{ name: "lane:normal" }] },
  "repos/acme/app/pulls/40/files": [{ filename: "src/features/lists/api.ts" }],
  "repos/acme/app/pulls/40/merge": { sha: "d".repeat(40), merged: true },
  "repos/acme/app/commits/main": { commit: { tree: { sha: TREE } } },
  [`repos/acme/app/commits/${SHA}`]: { commit: { tree: { sha: TREE } } },
  ...over,
});
// The fake gh answers by the last argument, so a query string is part of the path it looks up.
const withQuery = (answers) => Object.fromEntries(Object.entries(answers).map(([path, a]) =>
  [/comments$|files$/.test(path) ? `${path}?per_page=100` : path, a]));
const PROFILE = '[lanes]\ncoordination_issue = 1228\nmerge_clear = "exception"\n';

test("AC-2041-1: WHEN merge.mjs runs with no profile key THEN it reads no clear and merges as before", unixOnly, () => {
  const r = mergeRun(withQuery(restAnswers({ "repos/acme/app/pulls/40/files": [{ filename: "AGENTS.md" }] })), "[lanes]\ncoordination_issue = 1228\n");
  assert.equal(r.status, 0, r.out);
  assert.ok(!r.calls.some((c) => c.includes("/files") || c.includes("1228")), r.calls.join("\n"));
});

test("AC-2041-2/3: WHEN merge.mjs runs with merge_clear on THEN a protected path without a clear refuses, a clear merges, and the exception merges and prints the channel line", unixOnly, () => {
  const refused = mergeRun(withQuery(restAnswers({ "repos/acme/app/pulls/40/files": [{ filename: ".claude/settings.json" }] })), PROFILE);
  assert.equal(refused.status, 1, refused.out);
  assert.match(refused.out, /needs the organizer's clear at this head \(paths: \.claude\/settings\.json \(agent instructions\)\)/);
  assert.ok(refused.out.includes(clearLine("40", SHA)), "it names the exact clear line");
  assert.ok(!refused.calls.some((c) => c.includes("/merge")), "no merge call");

  const cleared = mergeRun(withQuery(restAnswers({ "repos/acme/app/pulls/40/files": [{ filename: ".claude/settings.json" }],
    "repos/acme/app/issues/1228/comments": [comment(77, clearLine("40", SHA))] })), PROFILE);
  assert.equal(cleared.status, 0, cleared.out);
  assert.match(cleared.out, /cleared: comment 77/);

  const exception = mergeRun(withQuery(restAnswers()), PROFILE);
  assert.equal(exception.status, 0, exception.out);
  assert.ok(exception.out.includes(unclearedLine("40", SHA)), exception.out);

  const bad = mergeRun(withQuery(restAnswers()), '[lanes]\nmerge_clear = "sometimes"\n');
  assert.equal(bad.status, 1, bad.out);
  assert.deepEqual(bad.calls, [], "a value it can't read refuses before any call");
});

test("AC-2041-1: WHEN the lanes table is indented THEN merge.mjs still requires a clear for protected paths", unixOnly, () => {
  const profile = '  [lanes]\nmerge_clear = "exception"\nmax_open_prs = 8\n';
  const answers = restAnswers({ "repos/acme/app/pulls/40/files": [{ filename: "AGENTS.md" }] });
  const r = mergeRun(withQuery(answers), profile);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /needs the organizer's clear at this head/);
  assert.ok(!r.calls.some((call) => call.includes("/merge")), "no merge call");
});

test("AC-2041-1: WHEN lanes settings occur inside a multiline string THEN merge.mjs reads no clear", unixOnly, () => {
  const profile = 'description = """\n  [lanes]\nmerge_clear = "exception"\n"""\n';
  const answers = restAnswers({ "repos/acme/app/pulls/40/files": [{ filename: "AGENTS.md" }] });
  const r = mergeRun(withQuery(answers), profile);
  assert.equal(r.status, 0, r.out);
  assert.ok(!r.calls.some((call) => call.includes("/files")), "no clear check");
});

test("AC-2041-1: WHEN a multiline description ends in a quote THEN merge.mjs uses default clearance", unixOnly, () => {
  const profile = 'description = """Use "tiny""""\n';
  const answers = restAnswers({ "repos/acme/app/pulls/40/files": [{ filename: "AGENTS.md" }] });
  const r = mergeRun(withQuery(answers), profile);
  assert.equal(r.status, 0, r.out);
  assert.ok(r.calls.some((call) => call.includes("/merge")), "merge was called");
  assert.ok(!r.calls.some((call) => call.includes("/files")), "no clear check");
});

test("AC-2041-3: WHEN merge_clear follows a nested array in lanes THEN protected paths still require a clear", unixOnly, () => {
  const profile = '[lanes]\nexamples = [\n  ["tiny"],\n]\nmerge_clear = "exception"\n';
  const answers = restAnswers({ "repos/acme/app/pulls/40/files": [{ filename: "AGENTS.md" }] });
  const r = mergeRun(withQuery(answers), profile);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /needs the organizer's clear at this head/);
  assert.ok(!r.calls.some((call) => call.includes("/merge")), "no merge call");
});
