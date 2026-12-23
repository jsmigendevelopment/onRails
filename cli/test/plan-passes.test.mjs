// Tests for the CTO planning passes (#3230): the script checks each pass of a plan, computes file-overlap lanes,
// and sends review findings back to the pass that owns them. The issue gives no check IDs, so these number its
// passes in order (decision 3230-1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { checkPlan } from "../../.agents/skills/issues/scripts/plan-passes.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/issues/scripts/plan-passes.mjs", import.meta.url));
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

const task = (id, extra = {}) => ({
  id, title: `Task ${id}`, what: `Build ${id}`, checks: [`WHEN ${id} runs THEN it works`],
  blockedBy: [], files: [`src/${id}.mjs`], milestone: 1, priority: "p1", size: 200, complexity: 3, ...extra,
});
const plan = (tasks, extra = {}) => ({
  context: { existing: [] }, goals: ["send"],
  milestones: [{ order: 1, title: "Send a reply", outcome: "When this is done, Jay can send a reply", goals: ["send"] }],
  tasks: tasks.map((t, i) => ({ ...t, tracer: i === 0 })), ...extra });
const has = (report, pattern) => report.errors.some((e) => pattern.test(e));

test("AC-3230-1: WHEN a pass-1 task has no acceptance checks or repeats live or planned work THEN pass 1 fails", () => {
  const live = { ref: "#12", title: "Task B", state: "live" };
  const report = checkPlan(plan([task("A", { checks: [] }), task("B")], { context: { existing: [live] } }), 1);
  assert.equal(report.ok, false);
  assert.ok(has(report, /A has no acceptance checks/));
  assert.ok(has(report, /B duplicates #12 \(live\)/));
  assert.equal(checkPlan(plan([task("A"), task("B")]), 1).ok, true);
});

test("AC-3230-2: WHEN dependencies form a cycle or name an unknown task THEN pass 2 fails and names it", () => {
  const report = checkPlan(plan([task("A", { blockedBy: ["B"] }), task("B", { blockedBy: ["A"] }), task("C", { blockedBy: ["Z"] })]), 2);
  assert.ok(has(report, /cycle (A -> B -> A|B -> A -> B)/));
  assert.ok(has(report, /C is blocked by unknown Z/));
});

test("AC-3230-2: WHEN a task has no links at all THEN pass 2 warns it is an orphan and still passes", () => {
  const report = checkPlan(plan([task("A"), task("B", { blockedBy: ["A"] }), task("C")]), 2);
  assert.equal(report.ok, true);
  assert.deepEqual(report.warnings.filter((w) => /orphan/.test(w)).length, 1);
  assert.match(report.warnings[0], /C is an orphan/);
});

test("AC-3230-3: WHEN two tasks share a file THEN pass 3 puts them in one lane and the rest run in parallel", () => {
  const tasks = [
    task("A", { files: ["src/shared.mjs", "src/a.mjs"] }),
    task("B", { files: ["src/shared.mjs"] }),
    task("C", { files: ["src/c.mjs", "AGENTS.md"] }),
    task("D", { files: ["src/d"], blockedBy: ["C"] }),
    task("E", { files: ["src/d/e.mjs", "AGENTS.md"] }),
  ];
  const report = checkPlan(plan(tasks), 3);
  assert.equal(report.ok, true, report.errors.join("\n"));
  assert.deepEqual(report.lanes.map((l) => [...l].sort()).sort(), [["A", "B"], ["C"], ["D", "E"]]);
  // A shared hot spot (AGENTS.md) never makes a lane; a folder holding a file does.
  assert.deepEqual(report.serialize.map(({ first, then }) => [first, then].sort()), [["A", "B"], ["D", "E"]]);
});

test("AC-3230-3: WHEN colliding tasks are already ordered by dependencies THEN nothing more is serialised", () => {
  const report = checkPlan(plan([task("A", { files: ["x.mjs"] }), task("B", { files: ["x.mjs"], blockedBy: ["A"] })]), 3);
  assert.deepEqual(report.lanes, [["A", "B"]]);
  assert.deepEqual(report.serialize, []);
});

test("AC-3230-3: WHEN a task touches a file in-flight work changes THEN pass 3 fails until it waits on that work", () => {
  const existing = [{ ref: "#40", title: "Other", state: "in-flight", files: ["src/A.mjs"] }];
  const failing = checkPlan(plan([task("A")], { context: { existing } }), 3);
  assert.ok(has(failing, /A touches src\/A\.mjs, which in-flight #40 also changes: add #40 to blockedBy/));
  assert.equal(checkPlan(plan([task("A", { blockedBy: ["#40"] })], { context: { existing } }), 3).ok, true);
});

test("AC-3230-4: WHEN milestones, priority, size or complexity break the bounds THEN pass 4 fails", () => {
  const tasks = [
    task("A", { milestone: 2, priority: "p3" }),
    task("B", { milestone: 2, size: 1000 }),
    task("C", { milestone: 2, complexity: 8, blockedBy: ["D"] }),
    task("D", { milestone: 3 }),
  ];
  const report = checkPlan(plan(tasks), 4);
  assert.ok(has(report, /no task is in milestone 1/));
  assert.ok(has(report, /A priority must be p0, p1 or p2/));
  assert.ok(has(report, /B is oversized \(1000 lines, split at 1000\)/));
  assert.ok(has(report, /C complexity 8 is over 7/));
  assert.ok(has(report, /C \(milestone 2\) waits on D \(milestone 3\)/));
  assert.match(checkPlan(plan([task("A", { size: 800 })]), 4).warnings.join("\n"), /A plans 800 lines, over 700/);
});

test("AC-3230-5: WHEN review findings come back THEN pass 5 fails and loops back to the earliest owning pass", () => {
  const review = [{ pass: 3, task: "A", note: "misses a file" }, { pass: 1, note: "a gap: no export task" }];
  const report = checkPlan(plan([task("A")], { review }), 5);
  assert.equal(report.ok, false);
  assert.equal(report.loopBack, 1);
  assert.equal(checkPlan(plan([task("A")], { review: [] }), 5).ok, true);
});

test("AC-3230-6: WHEN the script runs on a plan file THEN it prints the report and exits 0, 1 or 2", () => {
  const dir = tmp();
  const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: "utf8", env: safeEnv({ HOME: dir }) });
  put(dir, "good.json", JSON.stringify(plan([task("A")])));
  put(dir, "bad.json", JSON.stringify(plan([task("A", { checks: [] })])));
  put(dir, "broken.json", "{");
  const good = run(["--pass", "5", "good.json"]);
  assert.equal(good.status, 0, good.stderr);
  assert.deepEqual(JSON.parse(good.stdout).lanes, [["A"]]);
  assert.equal(run(["--pass", "1", "bad.json"]).status, 1);
  assert.equal(run(["--pass", "1", "broken.json"]).status, 2);
  assert.equal(run(["good.json"]).status, 2);
});

test("AC-3230-6: WHEN the CTO plans in passes THEN the issues skill names the passes and the script", () => {
  const skill = read(".agents/skills/issues/SKILL.md");
  const ref = read(".agents/skills/issues/references/planning-passes.md");
  assert.match(skill, /references\/planning-passes\.md/);
  for (const pass of ["Context", "What", "Dependencies", "Files and overlap", "Milestones and priority", "Review", "File"]) {
    assert.match(ref, new RegExp(`\\*\\*\\d\\. ${pass}`));
  }
  assert.match(ref, /plan-passes\.mjs --pass/);
  assert.equal(read(".claude/skills/issues/scripts/plan-passes.mjs"), read(".agents/skills/issues/scripts/plan-passes.mjs"));
});

test("host observation cannot hold the send, but subscribing still requires the send", () => {
  const marker = task("16b", { kind: "proof-only", title: "Witness a hosted marker" });
  const send = task("17", { title: "Persist a send", blockedBy: ["16b"] });
  const subscribe = task("18a", { blockedBy: ["17"] });
  const broken = checkPlan(plan([marker, send, subscribe]), 2);
  assert.match(broken.errors.join("\n"), /17.*proof-only.*16b/);
  const fixed = checkPlan(plan([{ ...send, blockedBy: [] }, subscribe, { ...marker, blockedBy: ["18a"] }]), 5);
  assert.equal(fixed.ok, true, fixed.errors.join("\n"));
  const existing = [{ ref: "#9", kind: "proof-only", title: "Time an installed notification" }];
  assert.match(checkPlan(plan([task("20b", { kind: "proof-only", blockedBy: ["#9"] })], { context: { existing } }), 2)
    .errors.join("\n"), /20b.*proof-only.*#9/);
});

test("an observation needs no invented code change or place in a build lane", () => {
  const code = task("18b");
  const proof = task("18c", { kind: "proof-only", blockedBy: ["18b"], files: [], size: 0 });
  const report = checkPlan(plan([code, proof]), 5);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.lanes, [["18b"]]);
});
