// #2375: jobs route through configuration, and each launch keeps a private record of the model and effort it asked for
// and the ones its runtime reported. The record sits beside the launch ledger, outside the checkout, so #1935 still
// keeps model names out of what is posted. Model names here are built from parts, so the repo commits none (#1935).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { block, check, fails, footer, header, ROOT, SCRIPT } from "./check-review-fixtures.mjs";
import * as records from "../src/insights-record.mjs";
import { DEFAULTS, resolveJob } from "../../.agents/skills/routing/scripts/roles.mjs";

const repo = (p) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
const LAUNCHES = repo(".agents/skills/coordinate/scripts/launches.mjs");
const ROLES = repo(".agents/skills/routing/scripts/roles.mjs");
const INSIGHTS = repo(".agents/skills/coordinate/scripts/insights.mjs");
const id = (...parts) => parts.join("-");
const BUILD = id("claude", "opus");
const BUILD_SEEN = id("claude", "opus", "9", "9");
const PLAN = id("gpt", "9", "9", "astra");
const OTHER = id("claude", "sonnet", "9", "9");
const SWITCH = /\[insights\] model = "unknown"/;
const HEAD = "a".repeat(40);
const ROUTING = `[routing]\nbuilder = "${BUILD}"\nbuilder_effort = "medium"\ncoordinator = "${BUILD}"\ncoordinator_effort = "medium"\ncto = "${PLAN}"\ncto_effort = "xhigh"\n`;

/** A checkout with the #1935 switch on, and a home folder whose profile holds `routing`. */
function project(routing = ROUTING, profile = '[insights]\nmodel = "unknown"\n') {
  const dir = tmp("onrails-launches-"), home = tmp("onrails-launches-home-");
  execFileSync("git", ["init", "-q", "-b", "main", dir]);
  mkdirSync(join(dir, "docs"));
  writeFileSync(join(dir, "docs", "profile.toml"), profile);
  mkdirSync(join(home, ".onrails"));
  writeFileSync(join(home, ".onrails", "profile.toml"), routing);
  const env = (more = {}) => safeEnv({ HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: dir, ONRAILS_NOW: "2026-12-18T12:00:00Z", ...more });
  const run = (args, input = "") => spawnSync(process.execPath, [LAUNCHES, ...args, "--project", "app"], { cwd: dir, input, encoding: "utf8", env: env() });
  const ok = (args, input) => {
    const r = run(args, input);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return r.stdout.trim();
  };
  const file = join(home, ".onrails", "boards", "app.launches.jsonl");
  const entries = () => readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const profiles = [{ label: "docs/profile.toml", text: profile }, { label: "~/.onrails/profile.toml", text: routing }];
  return { dir, home, env, run, ok, file, entries, profiles };
}

const attempt = (launch, generation, job = "build", head = HEAD) => ["--launch", launch, "--generation", String(generation), "--job", job, "--head", head];
const evidence = (fields) => JSON.stringify(fields);

test("AC-2375-1: WHEN a private routing fixture is set THEN build, code review, security review, CTO and planning resolve to its model and effort, with the reviewer floors", () => {
  const p = project();
  const pick = (job, profiles = p.profiles) => {
    const { model, effort } = resolveJob(profiles, job);
    return `${model} · ${effort}`;
  };
  assert.equal(pick("build"), `${BUILD} · medium`);
  assert.equal(pick("code-review"), `${BUILD} · medium`);
  assert.equal(pick("security-review"), `${BUILD} · high`, "one step above the code reviewer");
  assert.equal(pick("cto"), `${PLAN} · extra-high`);
  assert.equal(pick("planning"), `${PLAN} · extra-high`);

  // A builder above the coordinator's effort lifts both reviewers: never below the builder, security one step more.
  const higher = [{ label: "~/.onrails/profile.toml", text: ROUTING.replace('builder_effort = "medium"', 'builder_effort = "high"') }];
  assert.equal(pick("code-review", higher), `${BUILD} · high`);
  assert.equal(pick("security-review", higher), `${BUILD} · extra-high`);
  const top = [{ label: "~/.onrails/profile.toml", text: ROUTING.replace('builder_effort = "medium"', 'builder_effort = "xhigh"') }];
  assert.equal(pick("security-review", top), `${BUILD} · extra-high`, "extra-high is the top step");

  const cli = spawnSync(process.execPath, [ROLES, "--job", "planning", "--project", p.dir], { encoding: "utf8", env: p.env() });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(cli.stdout, `planning: ${PLAN} · extra-high (cto; ~/.onrails/profile.toml)\n`);
  const bad = spawnSync(process.execPath, [ROLES, "--job", "deploy"], { encoding: "utf8", env: p.env() });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /Unknown job "deploy"/);
});

test("AC-2375-2: WHEN a launch is requested THEN a private record outside the checkout holds its launch ID, generation and the resolver's settings", () => {
  const p = project();
  assert.equal(p.ok(["request", ...attempt("L1", 1, "security-review"), "--issue", "5", "--reason", "risky lane"]), "requested · L1#1 · security-review");
  const [entry] = p.entries();
  const route = resolveJob(p.profiles, "security-review");
  assert.deepEqual(
    { launch: entry.launch_id, generation: entry.generation, job: entry.job, role: entry.role, model: entry.requested_model, effort: entry.requested_effort, issue: entry.issue, head: entry.head_sha, reason: entry.route_reason },
    { launch: "L1", generation: 1, job: "security-review", role: "coordinator", model: route.model, effort: route.effort, issue: 5, head: HEAD, reason: "risky lane" },
  );
  if (process.platform !== "win32") assert.equal(statSync(p.file).mode & 0o777, 0o600);
  const files = execFileSync("git", ["-C", p.dir, "status", "--porcelain", "--untracked-files=all"], { encoding: "utf8" });
  assert.equal(files, "?? docs/profile.toml\n", "nothing but the fixture's own profile is in the checkout");

  // A board folder inside the checkout is refused, so the private record never reaches it.
  const inside = project();
  writeFileSync(join(inside.dir, "docs", "profile.toml"), `[board]\ndir = "${join(inside.dir, "boards").replace(/\\/g, "/")}"\n`);
  const r = inside.run(["request", ...attempt("L1", 1)]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /inside the checkout/);
});

test("AC-2375-3: WHEN the runtime's evidence differs from the request THEN both are kept and flagged, and a missing field stays unknown with a reason", () => {
  const p = project();
  p.ok(["request", ...attempt("L1", 1)]);
  assert.equal(p.ok(["observe", ...attempt("L1", 1)], evidence({ model: OTHER, effort: "high", model_source: "result modelUsage", effort_source: "api_request" })),
    "mismatch · L1#1 · build · differs: model, effort");
  const seen = p.entries()[1];
  assert.deepEqual([seen.actual_model, seen.actual_effort, seen.comparison, seen.mismatch], [OTHER, "high", "mismatch", ["model", "effort"]]);
  assert.equal(p.entries()[0].requested_model, BUILD, "the request is kept beside it");

  p.ok(["request", ...attempt("L2", 1)]);
  assert.equal(p.ok(["observe", ...attempt("L2", 1)], evidence({ model: BUILD_SEEN, model_source: "result modelUsage" })), "incomplete · L2#1 · build · unknown: effort");
  const partial = p.entries()[3];
  assert.deepEqual([partial.actual_model, partial.actual_effort, partial.effort_source, partial.unknown_reason], [BUILD_SEEN, null, null, "the runtime reported no effort"]);

  p.ok(["request", ...attempt("L3", 1)]);
  assert.equal(p.ok(["observe", ...attempt("L3", 1)], evidence({ model: BUILD_SEEN, effort: "Medium" })), "match · L3#1 · build", "a version of the requested model matches");
  const extra = p.run(["observe", ...attempt("L3", 1)], evidence({ model: BUILD_SEEN, prompt: "secret text" }));
  assert.equal(extra.status, 2);
  assert.match(extra.stderr, /prompt aren't kept/);
});

test("AC-2375-4: WHEN the private record holds model names THEN the public job record, Run: line and review verdict still obey #1935", () => {
  const p = project();
  const requested = p.ok(["request", ...attempt("L1", 1, "code-review")]);
  const observed = p.ok(["observe", ...attempt("L1", 1, "code-review")], evidence({ model: BUILD_SEEN, effort: "medium" }));
  for (const out of [requested, observed]) {
    for (const name of [BUILD, BUILD_SEEN, PLAN]) assert.doesNotMatch(out, new RegExp(name), "the launch lines name no model");
  }
  const seen = p.entries()[1];
  const job = ["line", "job", "job=review-code", "pr=40", `sha=${HEAD}`, "outcome=pass", `model=${seen.actual_model}`, `effort=${seen.actual_effort}`, "tool=claude-code"];
  const w = spawnSync(process.execPath, [INSIGHTS, ...job], { cwd: p.dir, encoding: "utf8", env: p.env() });
  assert.equal(w.status, 0, w.stderr);
  const record = records.parseLine(w.stdout.split("\n")[0]);
  assert.deepEqual([record.model, record.model_from, record.effort], ["unknown", "profile-forbids-model-names", "medium"]);
  assert.equal(w.stdout.split("\n").find((l) => l.startsWith("Run: ")), `Run: review-code · unknown · medium · unknown · #40 @ ${HEAD.slice(0, 7)} · unknown: profile-forbids-model-names`);
  assert.doesNotMatch(w.stdout, new RegExp(BUILD_SEEN));

  const draft = [header("pass"), `Reviewed with ${seen.actual_model}.`, block([]), footer(), ""].join("\n");
  fails(check(draft, { cwd: p.dir, path: resolve(ROOT, SCRIPT), env: p.env() }), SWITCH);
});

test("AC-2375-5: WHEN a launch is retried THEN the earlier attempt is kept, and evidence from another launch, job or revision can't satisfy the current one", () => {
  const p = project();
  p.ok(["request", ...attempt("L1", 1)]);
  p.ok(["observe", ...attempt("L1", 1)], evidence({ model: OTHER, effort: "medium" }));
  const before = readFileSync(p.file, "utf8");
  assert.equal(p.ok(["request", ...attempt("L1", 2, "build", "b".repeat(40))]), "requested · L1#2 · build");
  assert.ok(readFileSync(p.file, "utf8").startsWith(before), "the first attempt's lines are unchanged");
  assert.equal(p.ok(["status", "--launch", "L1"]), "requested · L1#2 · build", "the first attempt's evidence doesn't count for the retry");

  const refused = (args, input, message) => {
    const r = p.run(args, input);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, message);
  };
  const good = evidence({ model: BUILD_SEEN, effort: "medium" });
  refused(["observe", ...attempt("L1", 2, "code-review", "b".repeat(40))], good, /another job/);
  refused(["observe", ...attempt("L1", 2, "build", HEAD)], good, /another revision/);
  refused(["observe", ...attempt("L9", 2, "build", "b".repeat(40))], good, /no request for launch L9/);
  refused(["observe", ...attempt("L1", 1)], good, /already has its evidence/);
  refused(["request", ...attempt("L1", 2)], "", /a new attempt is generation 3/);
  refused(["request", ...attempt("L1", 4)], "", /a new attempt is generation 3/);
  assert.equal(p.ok(["status", "--launch", "L1"]), "requested · L1#2 · build");

  p.ok(["observe", ...attempt("L1", 2, "build", "b".repeat(40))], good);
  assert.equal(p.ok(["status", "--launch", "L1"]), "match · L1#2 · build");
  assert.equal(p.entries().filter((e) => e.generation === 1).length, 2, "generation 1 keeps its request and its evidence");
});

test("AC-2375-6: WHEN no profile overrides routing THEN jobs keep the kit's defaults, and the distributed copies match their source", () => {
  const route = (job) => resolveJob([], job);
  assert.deepEqual(route("build"), { job: "build", role: "builder", ...DEFAULTS.builder, from: "default" });
  assert.deepEqual(route("code-review"), { job: "code-review", role: "coordinator", ...DEFAULTS.coordinator, from: "default" });
  assert.equal(route("security-review").effort, "high");
  assert.deepEqual(route("planning"), { job: "planning", role: "cto", ...DEFAULTS.cto, from: "default" });
  assert.deepEqual(route("cto"), { ...route("planning"), job: "cto" });

  for (const file of ["routing/scripts/roles.mjs", "coordinate/scripts/launches.mjs", "coordinate/scripts/ledger.mjs", "routing/SKILL.md"]) {
    const source = readFileSync(repo(`.agents/skills/${file}`));
    for (const copy of [`.claude/skills/${file}`, `plugin/cli/kit/files/core/.agents/skills/${file}`, `plugin/cli/kit/files/core/.claude/skills/${file}`]) {
      assert.ok(readFileSync(repo(copy)).equals(source), `${copy} differs from .agents/skills/${file}`);
    }
  }
});
