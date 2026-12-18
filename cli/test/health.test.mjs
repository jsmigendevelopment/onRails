// #2393: autopilot's health check, its collector and the stuck-PR doctor. The check and the plan read saved files only;
// the collector reads a fake gh over REST.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { spawn, spawnSync } from "./child.mjs";
import { fake, fakeGh, safeEnv, tmp, unixOnly } from "./helpers.mjs";

const SCRIPTS = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/", import.meta.url));
const NOW = "2026-12-18T12:00:00Z";
const H = (h) => new Date(Date.parse(NOW) - h * 3600_000).toISOString();
const HEAD = "a".repeat(40);

const pr = (number, extra = {}) => ({ number, title: `PR ${number}`, created_at: H(1), updated_at: H(1), labels: [], head_sha: HEAD, closes: [], ...extra });
const project = (extra = {}) => ({ name: "app", repo: "acme/app", paused: false, prs: [], merged: [], last_merge_at: H(1), ready: 2, processes: { pm: "running" }, pm_log: "sweep done", ...extra });

/** A state folder holding the snapshot, the last sweep and the action log. */
function state({ projects = [project()], last = { at: H(0.1), rows: 1, not_read: [] }, actions = [] } = {}) {
  const dir = tmp("onrails-health-");
  writeFileSync(join(dir, "snapshot.json"), JSON.stringify({ at: H(0.1), interval_min: 10, projects }));
  if (last) writeFileSync(join(dir, "last-sweep.json"), JSON.stringify(last));
  writeFileSync(join(dir, "actions.jsonl"), actions.map((a) => JSON.stringify(a) + "\n").join(""));
  return dir;
}

/** Runs one script with the state folder and the test clock; no gh is on PATH unless env brings one. */
function run(script, args, dir, env = safeEnv({})) {
  const r = spawnSync(process.execPath, [join(SCRIPTS, script), ...args], { encoding: "utf8", env: { ...env, ONRAILS_HEALTH_DIR: dir, ONRAILS_NOW: NOW } });
  return { code: r.status, out: r.stdout, err: r.stderr, lines: r.stdout.trim().split("\n") };
}

test("AC-2393-1: WHEN the check runs THEN it reads only saved files, with no model and no gh, and prints each project's facts", () => {
  const dir = state({ projects: [project({ prs: [pr(1, { updated_at: H(3) }), pr(2)], processes: { pm: "running", merger: "stopped", worker: "running" } })] });
  const r = run("health.mjs", ["check"], dir);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.lines.at(-1), "app: ok · last merge 1.0h ago · 2 open PRs · 1 untouched >2h · 0 stuck · pm running, merger stopped, worker running · pm log: sweep done");
});

test("AC-2393-2: WHEN no PR is stuck THEN the check exits 0 and the doctor has nothing; WHEN one is THEN it exits 1 and the doctor plans it", () => {
  const calm = state();
  assert.equal(run("health.mjs", ["check"], calm).code, 0);
  assert.deepEqual(JSON.parse(run("doctor.mjs", ["plan", "--json"], calm).out), []);
  const stuck = state({ projects: [project({ prs: [pr(7, { created_at: H(30) }), pr(8, { labels: ["needs-human"] }), pr(9)] })] });
  const r = run("health.mjs", ["check"], stuck);
  assert.equal(r.code, 1);
  assert.match(r.lines.at(-1), / 2 stuck /);
  assert.deepEqual(JSON.parse(run("doctor.mjs", ["plan", "--json"], stuck).out).map((i) => [i.pr, i.action]), [[7, "review"], [8, "decide"]]);
});

test("AC-2393-3: WHEN the doctor acts on a PR THEN it writes one comment saying what it did, and refuses a second at that head", () => {
  const dir = state();
  const done = (...extra) => run("doctor.mjs", ["done", "--repo", "acme/app", "--pr", "7", "--head", HEAD, ...extra], dir);
  const first = done("--action", "close", "--replaced-by", "12");
  assert.equal(first.code, 0, first.err);
  assert.match(first.out, /^Doctor: Closed as superseded by #12\./);
  const second = done("--action", "review");
  assert.equal(second.code, 1);
  assert.match(second.err, /already has the doctor's comment at this head/);
  assert.equal(done("--action", "merge", "--head", "b".repeat(40)).code, 0, "a new head is a new touch");
});

test("AC-2393-4: WHEN one action repeats on one PR, a rate limit hits or a round is a no-op within 2h THEN the waste alarm leads the check", () => {
  const fix = { repo: "acme/app", pr: 5, action: "fix", head: HEAD };
  const actions = [
    { at: H(3), ...fix, outcome: "noop" },
    { at: H(1.5), ...fix, outcome: "noop" }, { at: H(1), ...fix, outcome: "changed" }, { at: H(0.5), ...fix, outcome: "changed" },
    { at: H(0.2), repo: "acme/app", action: "collect", outcome: "rate-limit" },
  ];
  const r = run("health.mjs", ["check"], state({ actions }));
  assert.deepEqual(r.lines.slice(0, 3), ["waste: acme/app#5 fix ×3 in 2h", "waste: 1 rate-limit hit in 2h", "waste: 1 no-op round in 2h"]);
  assert.equal(run("health.mjs", ["check"], state()).lines[0], "waste: none in 2h");
});

test("AC-2393-5: WHEN a fix round finds nothing at a head THEN it goes to review, and a second one makes it a blocker the doctor decides", () => {
  const dir = state({ projects: [project({ prs: [pr(5, { created_at: H(30), findings: true })] })] });
  const gate = () => run("health.mjs", ["fix-gate", "--repo", "acme/app", "--pr", "5", "--head", HEAD], dir).out.trim();
  const plan = () => JSON.parse(run("doctor.mjs", ["plan", "--json"], dir).out)[0];
  const noop = () => run("health.mjs", ["record", "--repo", "acme/app", "--pr", "5", "--action", "fix", "--head", HEAD, "--outcome", "noop"], dir);
  assert.equal(gate(), "fix");
  assert.equal(plan().action, "fix");
  noop();
  assert.equal(gate(), "review");
  assert.equal(plan().action, "review");
  noop();
  assert.equal(gate(), "blocker");
  assert.deepEqual([plan().action, plan().why], ["decide", "two no-op fix rounds at aaaaaaa"]);
});

test("AC-2393-6: WHEN a sweep is killed halfway THEN last_sweep_completed is unchanged, and after two intervals the check says sweep overdue", unixOnly, async () => {
  const dir = state();
  const before = readFileSync(join(dir, "last-sweep.json"), "utf8");
  writeFileSync(join(dir, "projects.json"), JSON.stringify({ interval_min: 10, projects: [{ name: "app", repo: "acme/app" }] }));
  const home = tmp("onrails-health-gh-");
  const gh = fakeGh(home, {});
  fake(join(home, "bin"), "gh", `#!/bin/sh\necho started >> "${join(home, "started")}"\nexec sleep 30\n`);
  const child = spawn(process.execPath, [join(SCRIPTS, "health-collect.mjs")], { env: { ...gh.env, ONRAILS_HEALTH_DIR: dir, ONRAILS_NOW: NOW }, stdio: "ignore" });
  for (let i = 0; i < 100 && !existsSync(join(home, "started")); i++) await sleep(100);
  assert.ok(existsSync(join(home, "started")), "the sweep began reading");
  child.kill("SIGKILL");
  await new Promise((done) => child.on("exit", done));
  assert.equal(readFileSync(join(dir, "last-sweep.json"), "utf8"), before);
  const late = run("health.mjs", ["check"], state({ last: { at: H(21 / 60), rows: 1, not_read: [] } }));
  assert.equal(late.lines[1], "sweep overdue: last completed 21 min ago (1 rows)");
  assert.equal(run("health.mjs", ["check"], state({ last: null })).lines[1], "sweep overdue: no sweep has completed");
  assert.equal(run("health.mjs", ["check"], dir).lines[1], "sweep: last completed 6 min ago (1 rows)");
});

test("AC-2393-7: WHEN a lane is paused with ready work THEN it prints paused; a lane with no ready work never flags", () => {
  const r = run("health.mjs", ["check"], state({ projects: [
    project({ name: "held", paused: true, last_merge_at: H(10) }),
    project({ name: "quiet", ready: 0, last_merge_at: H(50) }),
    project({ name: "slow", last_merge_at: H(5) }),
  ] }));
  assert.match(r.lines[2], /^held: paused · /);
  assert.match(r.lines[3], /^quiet: lane idle \(no ready work\) · /);
  assert.match(r.lines[4], /^slow: stalled \(2 ready, no merge in 5\.0h\) · /);
});

test("AC-2393-8: WHEN the collector cannot read a project THEN the check prints unknown since that time, never 0 stuck", unixOnly, () => {
  const dir = tmp("onrails-health-");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "projects.json"), JSON.stringify({ interval_min: 10, projects: [{ name: "app", repo: "acme/app" }] }));
  const gh = fakeGh(tmp("onrails-health-gh-"), {
    "repos/acme/app/pulls?state=open&per_page=100": { ghError: "gh: API rate limit exceeded (HTTP 403)" },
    "repos/acme/app/pulls?state=closed&sort=updated&direction=desc&per_page=50": [{ number: 3, merged_at: H(2), body: "Closes #40" }],
    "repos/acme/app/issues?state=open&labels=status:ready&per_page=100": [{ number: 40 }],
  });
  assert.equal(run("health-collect.mjs", [], dir, gh.env).code, 0);
  const r = run("health.mjs", ["check"], dir);
  assert.equal(r.code, 0);
  assert.equal(r.lines[0], "waste: 1 rate-limit hit in 2h");
  assert.equal(r.lines[1], "sweep: last completed 0 min ago (1 rows, not read: app prs)");
  assert.equal(r.lines[2], `app: ok · last merge 2.0h ago · PRs unknown since ${NOW.replace("Z", ".000Z")} · pm log: (empty)`);
  assert.doesNotMatch(r.out, /0 stuck/);
});

test("AC-2393-9: WHEN a stuck PR is superseded, owner-only, or approved and green at its head THEN the doctor closes, leaves or merges it", () => {
  const old = H(30);
  const dir = state({ projects: [project({
    merged: [{ number: 20, merged_at: H(2), closes: [40] }],
    prs: [
      pr(11, { created_at: old, closes: [40] }),
      pr(12, { created_at: old, title: "Rotate the Stripe API key" }),
      pr(13, { created_at: old, approved_sha: HEAD, green_sha: HEAD }),
      pr(14, { created_at: old, approved_sha: "b".repeat(40), green_sha: HEAD }),
    ],
  })] });
  const plan = JSON.parse(run("doctor.mjs", ["plan", "--json"], dir).out);
  assert.deepEqual(plan.map((i) => [i.pr, i.action]), [[11, "close"], [12, "owner"], [13, "merge"], [14, "review"]]);
  assert.equal(plan[0].replaced_by, 20);
  assert.equal(plan[2].head, HEAD);
});
