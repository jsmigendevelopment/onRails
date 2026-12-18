// #2041 (decision 2041-1): parked claims don't hold a slot. Where docs/profile.toml sets `[lanes] max_open_prs`,
// overlap.mjs counts only --in-flight against "In flight at once", checks --parked for clashes too, and refuses at the
// open pull request ceiling. Unset, it counts nothing, as before. A fake gh answers the API.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { fakeGh, put, tmp, unixOnly } from "./helpers.mjs";
import { countProblem, inFlightLimit, openCeiling } from "../../.agents/skills/coordinate/scripts/overlap.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/overlap.mjs", import.meta.url));
const issue = (modules) => ({ user: { login: "owner" }, editor: null, lastEditedAt: null, body: `## Goal\nA.\n\n- **Modules:** ${modules}\n` });
const PROFILE = "[lanes]\nmax_open_prs = 8\n";

test("AC-2041-5: WHEN the counts are read THEN the limit comes from docs/stack.md (3 when unset) and the ceiling from [lanes] max_open_prs", () => {
  assert.equal(inFlightLimit(""), 3);
  assert.equal(inFlightLimit("- **In flight at once:** 5\n"), 5);
  assert.equal(openCeiling(""), null);
  assert.equal(openCeiling(PROFILE), 8);
  assert.throws(() => openCeiling('[lanes]\nmax_open_prs = "lots"\n'), /positive number/);
  assert.throws(() => openCeiling("[lanes]\nmax_open_prs = 0\n"), /positive number/);
  let reads = 0;
  const open = (n) => () => (reads++, n);
  assert.equal(countProblem({ moving: ["5", "6"], limit: 3, ceiling: 8, open: open(7) }), null);
  assert.match(countProblem({ moving: ["5", "6", "8"], limit: 3, ceiling: 8, open: open(0) }), /3 in flight \(#5, #6, #8\), at the limit of 3; parked claims don't count/);
  assert.equal(reads, 1, "at the limit, the open pull requests aren't read");
  assert.match(countProblem({ moving: [], limit: 3, ceiling: 8, open: open(8) }), /8 open pull requests, at the ceiling of 8, parked ones included/);
});

/** overlap.mjs for candidate 7 in a folder holding `profile` and `stack`, with issues 5, 6, 8 and 9 on their own modules. */
function overlap(args, { profile, stack, open = 0, modules = {} } = {}) {
  const dir = tmp("onrails-overlap-parked-");
  if (profile !== undefined) put(dir, "docs/profile.toml", profile);
  if (stack !== undefined) put(dir, "docs/stack.md", stack);
  const issues = { 7: "features/new", 5: "features/a", 6: "features/b", 8: "features/c", 9: "features/d", ...modules };
  const fake = fakeGh(tmp("onrails-overlap-parked-gh-"), {
    "repos/acme/app": { default_branch: "main", owner: { login: "owner" } },
    "repos/acme/app/git/matching-refs/heads": [],
    "repos/acme/app/pulls?state=open&per_page=100": Array.from({ length: open }, (_, i) => ({ number: 100 + i })),
    ...Object.fromEntries(Object.entries(issues).map(([n, m]) => [`repos/acme/app/issues/${n}`, issue(m)])),
  });
  const r = spawnSync(process.execPath, [SCRIPT, "7", "--repo", "acme/app", ...args], { cwd: dir, encoding: "utf8", env: fake.env });
  return { ...r, calls: fake.calls() };
}

test("AC-2041-5: WHEN max_open_prs is set THEN parked claims don't count, but still clash, and the open PR ceiling refuses", unixOnly, () => {
  const full = overlap(["--in-flight", "5,6,8"], { profile: PROFILE });
  assert.equal(full.status, 1, full.stderr);
  assert.match(full.stderr, /#7 waits: 3 in flight \(#5, #6, #8\), at the limit of 3/);
  const parked = overlap(["--in-flight", "5,6", "--parked", "8,9"], { profile: PROFILE, open: 5 });
  assert.equal(parked.status, 0, parked.stderr);
  assert.match(parked.stdout, /#7 can start .*no overlap with #5, #6, #8, #9/);
  const clash = overlap(["--in-flight", "", "--parked", "9"], { profile: PROFILE, modules: { 9: "features/new" } });
  assert.equal(clash.status, 1, clash.stderr);
  assert.match(clash.stderr, /#7 and #9 both name module features\/new/);
  const ceiling = overlap(["--in-flight", "", "--parked", "5"], { profile: PROFILE, open: 8 });
  assert.equal(ceiling.status, 1, ceiling.stderr);
  assert.match(ceiling.stderr, /8 open pull requests, at the ceiling of 8/);
  const raised = overlap(["--in-flight", "5,6,8"], { profile: PROFILE, stack: "- **In flight at once:** 4\n" });
  assert.equal(raised.status, 0, raised.stderr);
  const bad = overlap(["--in-flight", ""], { profile: "[lanes]\nmax_open_prs = 0\n" });
  assert.equal(bad.status, 2, bad.stderr);
});

test("AC-2041-5: WHEN the lanes table is indented THEN overlap.mjs still refuses at eight open PRs", unixOnly, () => {
  const profile = '  [lanes]\nmerge_clear = "exception"\nmax_open_prs = 8\n';
  const r = overlap(["--in-flight", "", "--parked", "5"], { profile, open: 8 });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /8 open pull requests, at the ceiling of 8/);
});

test("AC-2041-6: WHEN max_open_prs is unset THEN overlap.mjs counts nothing, and --parked only adds the clash check", unixOnly, () => {
  const many = overlap(["--in-flight", "5,6,8,9"], { open: 20 });
  assert.equal(many.status, 0, many.stderr);
  assert.ok(!many.calls.includes("pulls?state=open"), "no open pull request read");
  const clash = overlap(["--in-flight", "", "--parked", "9"], { modules: { 9: "features/new" } });
  assert.equal(clash.status, 1, clash.stderr);
  assert.equal(overlap(["--in-flight", "", "--parked", "x"]).status, 2, "a parked list that isn't numbers is a usage error");
});

test("AC-2041-6: WHEN lanes settings occur inside a multiline string THEN overlap.mjs counts no open PRs", unixOnly, () => {
  const profile = 'description = """\n  [lanes]\nmax_open_prs = 8\n"""\n';
  const r = overlap(["--in-flight", ""], { profile, open: 8 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.calls.includes("pulls?state=open"), "no open pull request read");
});

test("AC-2041-6: WHEN a multiline description ends in a quote THEN overlap.mjs allows a start without a ceiling", unixOnly, () => {
  const profile = 'description = """Use "tiny""""\n';
  const r = overlap(["--in-flight", ""], { profile, open: 8 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /#7 can start/);
  assert.ok(!r.calls.includes("pulls?state=open"), "no open pull request read");
});

test("AC-2041-5: WHEN max_open_prs follows a nested array in lanes THEN overlap.mjs still refuses at eight", unixOnly, () => {
  const profile = '[lanes]\nexamples = [\n  ["tiny"],\n]\nmax_open_prs = 8\n';
  const r = overlap(["--in-flight", ""], { profile, open: 8 });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /8 open pull requests, at the ceiling of 8/);
});
