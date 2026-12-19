// #1902: `merge.mjs <pr> --repo <owner>/<name> --sha <sha> [--coordination <n>]` runs missing-records.mjs --after-gate,
// and only on its exit 0 squash-merges over REST pinned to the sha, then checks that main's tree is the head's tree.
// A copy of the script runs in a temp folder next to a fake missing-records.mjs that logs its arguments and does what
// plan.json says; a fake gh answers the REST calls and logs them, so no test calls GitHub.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { execFileSync, spawnSync } from "./child.mjs";
import { fakeGh, put, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { REPO, SCRIPTS, SHA } from "./insights-land-fakes.mjs";
import { coordinateText } from "./coordinate-text.mjs";

const MERGED = "d".repeat(40);
const TREE = "e".repeat(40);
const MERGE_PATH = "repos/acme/app/pulls/40/merge";
const MERGE_CALL = `api --method PUT -f merge_method=squash -f sha=${SHA} ${MERGE_PATH}`;
// The fake check logs its arguments, prints plan.out and exits plan.status; plan.crash throws instead.
const FAKE_CHECK = `import { appendFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
appendFileSync(join(here, "checks.log"), JSON.stringify(process.argv.slice(2)) + "\\n");
const plan = JSON.parse(readFileSync(join(here, "plan.json"), "utf8"));
if (plan.crash) throw new Error("fake crash");
process.stdout.write(plan.out ?? "");
process.exitCode = plan.status ?? 0;
`;

/** The REST answers for a clean merge of #40: the merge call, then main and the head with the same tree. */
const api = (over = {}) => ({
  [MERGE_PATH]: { sha: MERGED, merged: true, message: "Pull Request successfully merged" },
  "repos/acme/app/commits/main": { sha: MERGED, commit: { tree: { sha: TREE } } },
  [`repos/acme/app/commits/${SHA}`]: { sha: SHA, commit: { tree: { sha: TREE } } },
  ...over,
});

// #2457: the profile picks the gates mode. These fakes stand in for gates-mode.mjs and merge-clear.mjs, whose own
// tests read real profiles; the checks gate below is opted into with [gates] mode = "gate".
const FAKE_MODE = `export const readMode = (text) => ({ mode: /mode = "gate"/.test(text) ? "gate" : "audit", why: null });\n`;
const FAKE_CLEAR = `export const clearMode = () => "off";\n`;
// A fake step for the audit path: logs its name and arguments, exits plan[name] (0 when unset).
const FAKE_STEP = (name) => FAKE_CHECK.replace('JSON.stringify(process.argv.slice(2))', `JSON.stringify(["${name}", ...process.argv.slice(2)])`)
  .replace('readFileSync(join(here, "plan.json"), "utf8"))', `readFileSync(join(here, "plan.json"), "utf8"))["${name}"] ?? {}`);
const AUDIT_STEPS = ["agent-files.mjs", "merge-hold.mjs", "head-gate.mjs"];

/** Runs a copy of merge.mjs with `args`, next to a fake missing-records.mjs run as `plan` says, against `answers`. */
function merge(answers, { plan = {}, args = [], noCheck = false, profile = '[gates]\nmode = "gate"\n', red = false } = {}) {
  const dir = tmp("onrails-merge-");
  execFileSync("git", ["init", "-q"], { cwd: dir, env: safeEnv() });
  for (const name of ["merge.mjs", "command-for.mjs", "main-status.mjs", "stop-switch.mjs"]) put(dir, name, readFileSync(join(REPO, SCRIPTS, name), "utf8"));
  put(dir, "gates-mode.mjs", FAKE_MODE);
  put(dir, "merge-clear.mjs", FAKE_CLEAR);
  if (profile !== null) put(dir, "docs/profile.toml", profile);
  for (const name of AUDIT_STEPS) put(dir, name, FAKE_STEP(name));
  put(dir, "missing-records.mjs", FAKE_CHECK);
  put(dir, "plan.json", JSON.stringify(plan));
  if (noCheck) rmSync(join(dir, "missing-records.mjs"));
  if (red) execFileSync(process.execPath, [join(dir, "main-status.mjs"), "red"], { cwd: dir, env: safeEnv() });
  const gh = fakeGh(tmp("onrails-merge-gh-"), answers, {}, { cwd: dir });
  const argv = [join(dir, "merge.mjs"), "40", "--repo", "acme/app", "--sha", SHA, ...args];
  const r = spawnSync(process.execPath, argv, { cwd: dir, encoding: "utf8", env: gh.env });
  const log = join(dir, "checks.log");
  const checks = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
  const calls = gh.calls().split("\n").filter(Boolean);
  return { ...r, out: r.stdout + r.stderr, checks, calls };
}

const mergeCalls = (calls) => calls.filter((line) => line.includes("/merge"));

test("AC-1902-1: WHEN missing-records.mjs --after-gate exits non-zero for the PR THEN merge.mjs exits 1, says why, and makes no merge call", unixOnly, async (t) => {
  const cases = [
    ["it exits 1", { plan: { status: 1, out: "Missing: 1 of 7 checks failed (merge-hold.mjs).\n" } }, /missing-records\.mjs --after-gate exited 1/],
    ["it crashes", { plan: { crash: true } }, /missing-records\.mjs --after-gate exited 1/],
    ["it isn't there", { noCheck: true }, /missing-records\.mjs --after-gate (?:exited|couldn't)/],
  ];
  for (const [name, opts, why] of cases) {
    await t.test(name, () => {
      const r = merge(api(), opts);
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, why);
      assert.match(r.out, /not merged/i);
      assert.deepEqual(r.calls, [], "no REST call at all, so no merge call");
    });
  }
  const r = merge(api(), { plan: { status: 1, out: "- merge-hold.mjs: FAIL (exit 1)\n" } });
  assert.deepEqual(r.checks, [["40", "--repo", "acme/app", "--sha", SHA, "--after-gate"]]);
  assert.ok(r.out.includes("- merge-hold.mjs: FAIL (exit 1)"), "the check's own list shows");
});

test("AC-1902-2: WHEN the check passes THEN merge.mjs makes exactly one squash merge call over REST, pinned to --sha", unixOnly, () => {
  const r = merge(api());
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.checks, [["40", "--repo", "acme/app", "--sha", SHA, "--after-gate"]]);
  assert.deepEqual(mergeCalls(r.calls), [MERGE_CALL]);
  assert.ok(r.calls.every((line) => line.startsWith("api ") && !/graphql/i.test(line)), r.calls.join("\n"));
  assert.ok(r.out.includes(`merged #40 as ${MERGED}`), r.out);
  assert.ok(r.out.includes(`main's tree ${TREE} equals the head's tree`), r.out);
  const coordinated = merge(api(), { args: ["--coordination", "1228"] });
  assert.equal(coordinated.status, 0, coordinated.out);
  assert.deepEqual(coordinated.checks, [["40", "--repo", "acme/app", "--sha", SHA, "--after-gate", "--coordination", "1228"]]);
});

test("AC-1902-3: WHEN the merge call fails, or main's tree after it differs from the head's THEN merge.mjs exits 1 and names it", unixOnly, async (t) => {
  const other = "f".repeat(40);
  const cases = [
    ["the call is refused", { [MERGE_PATH]: { ghError: "gh: Head branch was modified. Review and try the merge again. (HTTP 409)" } },
      /merge call failed: gh: Head branch was modified/],
    ["GitHub says it didn't merge", { [MERGE_PATH]: { sha: null, merged: false, message: "Pull Request is not mergeable" } },
      /merge call failed: Pull Request is not mergeable/],
    ["main's tree differs", { "repos/acme/app/commits/main": { sha: MERGED, commit: { tree: { sha: other } } } },
      new RegExp(`main's tree ${other} differs from the head's tree ${TREE}`)],
    ["main can't be read", { "repos/acme/app/commits/main": { ghError: "gh: Server Error (HTTP 502)" } },
      /can't read the trees.*Server Error/],
  ];
  for (const [name, over, why] of cases) {
    await t.test(name, () => {
      const r = merge(api(over));
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, why);
      assert.equal(mergeCalls(r.calls).length, 1, "one merge call, never a retry");
    });
  }
});

test("AC-1902-4: WHEN coordinate/SKILL.md's merge step is read THEN it runs merge.mjs and no longer gives gh pr merge or the raw merge call", () => {
  const text = coordinateText();
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.startsWith("7. **Merge through one queue,**"));
  const end = lines.findIndex((l, i) => i > start && /^\d+\. /.test(l));
  assert.ok(start >= 0 && end > start, "step 7, the merge step, is there");
  const merging = lines.slice(start, end).join("\n");
  const line = lines.slice(start, end).find((l) => l.startsWith("   - Merge exactly the commit that was checked"));
  assert.ok(line?.includes("`node .agents/skills/coordinate/scripts/merge.mjs <n> --repo <owner>/<repo> --sha <sha>`"), line);
  assert.doesNotMatch(merging, /gh pr merge|--match-head-commit|pulls\/<n>\/merge/);
  assert.doesNotMatch(text, /gh pr merge/);
});

test("#1902: WHEN the arguments are wrong THEN it exits 2 and runs nothing", unixOnly, () => {
  for (const args of [["--sha", SHA], ["--coordination", "x"], ["--record"], ["--coordination"]]) {
    const r = merge(api(), { args });
    assert.equal(r.status, 2, `${JSON.stringify(args)}: ${r.out}`);
    assert.match(r.stderr, /usage: merge\.mjs <pr> --repo/);
    assert.deepEqual(r.checks, [], "no check ran");
    assert.deepEqual(r.calls, [], "no REST call");
  }
});

const AUDIT_ARGS = [["agent-files.mjs", "gate", "40", "--repo", "acme/app", "--head", SHA], ["merge-hold.mjs", "40", "--repo", "acme/app"],
  ["head-gate.mjs", "40", "--repo", "acme/app", "--sha", SHA, "--review-only"]];

test("AC-2457-1: WHEN the profile leaves the gates mode at audit THEN the merge reads the review, not a check, and a red main doesn't halt it", unixOnly, async (t) => {
  for (const [name, profile] of [["no profile", null], ["no [gates] table", "[lanes]\n"], ['mode = "audit"', '[gates]\nmode = "audit"\n']]) {
    await t.test(name, () => {
      const r = merge(api(), { profile, plan: { status: 1 } });
      assert.equal(r.status, 0, r.out);
      assert.deepEqual(r.checks, AUDIT_ARGS, "missing-records --after-gate, which needs a check record, never runs");
      assert.deepEqual(mergeCalls(r.calls), [MERGE_CALL]);
      assert.match(r.out, /periodic audit/);
    });
  }
  await t.test("main marked red", () => {
    const r = merge(api(), { profile: null, red: true });
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(mergeCalls(r.calls), [MERGE_CALL]);
  });
  await t.test("the gate mode still halts on a red main", () => {
    const r = merge(api(), { red: true });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /main is red/);
  });
});

test("AC-2457-2: WHEN the review-only head gate, the hold or the agent-file guard fails in audit THEN no merge call is made", unixOnly, async (t) => {
  for (const [step, at] of [["agent-files.mjs", 1], ["merge-hold.mjs", 2], ["head-gate.mjs", 3]]) {
    await t.test(step, () => {
      const r = merge(api(), { profile: null, plan: { [step]: { status: 1 } } });
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, new RegExp(`not merged: ${step.replace(".", "\\.")} exited 1`));
      assert.deepEqual(r.checks, AUDIT_ARGS.slice(0, at), "it stops at the first failure");
      assert.deepEqual(r.calls, [], "no merge call");
    });
  }
});

test("AC-2457-3: WHEN merge.mjs's audit path is read THEN it references no check result", () => {
  const text = readFileSync(join(REPO, SCRIPTS, "merge.mjs"), "utf8");
  const body = (name) => {
    const start = text.indexOf(`function ${name}(`);
    const end = text.indexOf("\n}\n", start);
    assert.ok(start >= 0 && end > start, `${name} is there`);
    return text.slice(start, end);
  };
  const reviewPath = body("reviewPath");
  assert.doesNotMatch(reviewPath, /Checks:|missing-records|check record|mainHalt/);
  assert.match(reviewPath, /"--review-only"/);
  const main = body("main");
  const auditBranch = main.slice(main.indexOf("} else if (audit) {"), main.indexOf("} else {", main.indexOf("} else if (audit) {")));
  assert.doesNotMatch(auditBranch, /afterGate|missing-records|Checks:/);
  assert.match(main, /const halt = audit \? null : mainHalt\(opts\)/);
  assert.match(main, /const latest = audit \? null : mainHalt\(opts\)/);
});
