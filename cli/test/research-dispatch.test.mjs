import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const scripts = fileURLToPath(new URL("../../.agents/skills/research/scripts/", import.meta.url));
const { claim, readLocks, runOne, sweep } = await import(join(scripts, "research-dispatch.mjs"));
const { CAP, revisionOf } = await import(join(scripts, "research-answer.mjs"));

const NOW = Date.parse("2026-12-18T12:00:00Z");
const SHA = "9f6b24c3aa11bb22cc33dd44ee55ff6677889900";
const REPO = "owner/app";
const OPEN = { restricted: { terms: ["Bluebird"] } };

function question(number, extra = {}) {
  return { number, state: "open", title: `CTO: question ${number}`, created_at: "2026-12-18T11:50:00Z", labels: [{ name: "research" }],
    body: "Should we do it?\n\nLibrary checked: research/topic - nothing found.", ...extra };
}

function fakeGh() {
  const calls = [];
  const gh = (args, input) => { calls.push({ args, input: input && JSON.parse(input) }); return "{}"; };
  const comments = () => calls.filter((c) => c.input?.body).map((c) => c.input.body);
  return { gh, calls, comments };
}

function setup(files = {}) {
  const project = tmp("dispatch-project-");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(project, path, ".."), { recursive: true });
    writeFileSync(join(project, path), text);
  }
  return { project, dir: tmp("dispatch-state-"), library: tmp("dispatch-library-") };
}

function sweepOnce(env, issues, gh, now = NOW) {
  const launched = [];
  const out = sweep({ repo: REPO, project: env.project, dir: env.dir, issues, gh, launch: (issue, token) => launched.push({ issue, token }), now });
  return { ...out, launched };
}

const MISS = () => ({ state: "miss", ref: null, receipt: { state: "miss" } });

function runLaunched(env, { issue, token }, gh, { report, sha = SHA, issueText, lookup = MISS } = {}) {
  let modelCalls = 0;
  const out = runOne({
    repo: REPO, project: env.project, dir: env.dir, issue, token, gh, now: () => NOW,
    readIssue: () => issueText ?? question(issue), mainSha: () => sha, lookup,
    runModel: () => { modelCalls += 1; return report; },
    libraryFolder: () => ({ folder: env.library }), restricted: OPEN.restricted,
  });
  return { ...out, modelCalls };
}

const goodReport = (canary = "") => `# Report\n\nPrivate detail ${canary} at ~/code/library/research/x/REPORT.md.\n\n## Public recommendation\n\nShip option B.\n\nChecked: dispatch is single-launcher on main @ ${SHA.slice(0, 12)}\n`;

test("AC-2391-1: WHEN a CTO issue is swept THEN a run files a library entry and posts an answer comment with no human step", () => {
  const env = setup();
  const { gh, comments, calls } = fakeGh();
  const swept = sweepOnce(env, [question(7)], gh);
  assert.deepEqual(swept.launched.map((l) => l.issue), [7]);
  const run = runLaunched(env, swept.launched[0], gh, { report: goodReport() });
  assert.equal(run.code, 0);
  const entry = join(env.library, `cto-7-${revisionOf(question(7))}`);
  for (const file of ["BRIEF.md", "REPORT.md", "provenance.json"]) assert.ok(existsSync(join(entry, file)), file);
  assert.equal(JSON.parse(readFileSync(join(entry, "provenance.json"), "utf8")).schema, "research-provenance/1");
  assert.match(comments().at(-1), /^Ship option B\./);
  assert.ok(calls.some((c) => c.args.includes("repos/owner/app/issues/7/labels") && c.input.labels[0] === "research:done"));
  assert.equal(readLocks(env.dir).get(7).status, "done");
});

test("AC-2391-2: WHEN the library already answers the question THEN the comment is the citation only", () => {
  const env = setup();
  const { gh, comments } = fakeGh();
  const [launched] = sweepOnce(env, [question(8)], gh).launched;
  runLaunched(env, launched, gh, { report: "Library answer: research/older-topic/REPORT.md\n\nLong reasoning that must stay private." });
  assert.match(comments().at(-1), /^The research library already answers this question\. Library reference: `cto-8-[0-9a-f]{12}`/);
  assert.doesNotMatch(comments().at(-1), /older-topic|reasoning/);
});

test("AC-2391-3: WHEN two sweeps see the same question THEN it is dispatched once", () => {
  const env = setup();
  const { gh } = fakeGh();
  assert.equal(sweepOnce(env, [question(9)], gh).launched.length, 1);
  assert.equal(sweepOnce(env, [question(9)], gh, NOW + 60000).launched.length, 0);
});

test("AC-2391-4: WHEN the report holds a private canary string THEN the posted comment never contains it", () => {
  const env = setup();
  const { gh, comments } = fakeGh();
  const [launched] = sweepOnce(env, [question(10)], gh).launched;
  runLaunched(env, launched, gh, { report: goodReport("CANARY-5e1f-private") });
  assert.ok(readFileSync(join(env.library, `cto-10-${revisionOf(question(10))}`, "REPORT.md"), "utf8").includes("CANARY-5e1f-private"));
  assert.ok(comments().every((body) => !body.includes("CANARY-5e1f-private")));
});

test("AC-2391-4: WHEN the public section names a restricted term, a link or a private path THEN it is withheld", () => {
  for (const leak of ["Bluebird does it better.", "See https://example.org/x.", "See research/topic/REPORT.md."]) {
    const env = setup();
    const { gh, comments } = fakeGh();
    const [launched] = sweepOnce(env, [question(11)], gh).launched;
    runLaunched(env, launched, gh, { report: `## Public recommendation\n\n${leak}\n\nChecked: x @ ${SHA.slice(0, 12)}\n` });
    assert.match(comments().at(-1), /withheld/);
    assert.ok(!comments().at(-1).includes(leak), leak);
  }
});

test("AC-2391-5: WHEN two sweeps run at once THEN one run is launched", () => {
  const env = setup();
  const { gh } = fakeGh();
  // The other sweep holds the planning lock: this one launches nothing.
  mkdirSync(env.dir, { recursive: true });
  writeFileSync(join(env.dir, "sweep.lock"), "");
  const blocked = sweepOnce(env, [question(12)], gh);
  assert.deepEqual(blocked.launched, []);
  assert.match(blocked.lines[0], /another sweep is dispatching/);
  // The other sweep already claimed this revision: this one skips it.
  utimesSync(join(env.dir, "sweep.lock"), new Date(NOW - 10 * 60000), new Date(NOW - 10 * 60000));
  assert.equal(claim(env.dir, 12, revisionOf(question(12))), true);
  const second = sweepOnce(env, [question(12)], gh);
  assert.deepEqual(second.launched, []);
  assert.match(second.lines.join("\n"), /skip #12: another sweep launched it/);
});

test("AC-2391-6: WHEN the question already has a recorded decision THEN that record comes back with no model call", () => {
  // A fixture record, built at run time so the decision-ID check doesn't read it as a citation of a real decision.
  const id = [13, 1].join("-");
  const env = setup({ [`docs/decisions/${id}.md`]: `# Decision ${id}\n\n- **Decision:** Use one launcher.\n` });
  const { gh, comments } = fakeGh();
  const swept = sweepOnce(env, [question(13)], gh);
  assert.deepEqual(swept.launched, []);
  assert.equal(comments()[0].split("\n")[0], `Recorded decision ${id} already answers this question: \`docs/decisions/${id}.md\`. No model run.`);
  assert.equal(sweepOnce(env, [question(13)], gh, NOW + 60000).lines.length, 0);
});

test("AC-2391-7: WHEN the run entry point is called without an issue number THEN it does nothing", () => {
  const script = join(scripts, "research-dispatch.mjs");
  for (const args of [["run", "--repo", REPO, "--token", "t"], ["run", "--repo", REPO], ["sweep", "--repo", REPO, "--issue", "4"], []]) {
    const out = spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: safeEnv() });
    assert.equal(out.status, 2, args.join(" "));
    assert.match(out.stderr, /^Usage:/);
  }
});

test("AC-2391-7: WHEN a run is started without the sweep's claim token THEN it does nothing", () => {
  const env = setup();
  const { gh, calls } = fakeGh();
  sweepOnce(env, [question(14)], gh);
  const before = calls.length;
  const out = runLaunched(env, { issue: 14, token: "not-the-token" }, gh, { report: goodReport() });
  assert.equal(out.code, 2);
  assert.equal(out.modelCalls, 0);
  assert.equal(calls.length, before);
});

test("AC-2391-8: WHEN a research issue has waited 30 min with no run THEN the sweep alarms", () => {
  const env = setup();
  const { gh } = fakeGh();
  const issues = [1, 2, 3, 4].map((n) => question(n, { created_at: "2026-12-18T11:00:00Z" }));
  const out = sweepOnce(env, issues, gh);
  assert.equal(out.code, 1);
  assert.deepEqual(out.lines.filter((l) => l.startsWith("ALARM")), ["ALARM #4 has waited 60 min with no research run"]);
  const fresh = sweepOnce(setup(), [1, 2, 3, 4].map((n) => question(n)), fakeGh().gh);
  assert.equal(fresh.code, 0);
});

test("AC-2391-9: WHEN more questions wait than the cap THEN only three run at once, one lock per issue", () => {
  const env = setup();
  const { gh } = fakeGh();
  const issues = [21, 22, 23, 24, 25].map((n) => question(n));
  assert.equal(CAP, 3);
  assert.deepEqual(sweepOnce(env, issues, gh).launched.map((l) => l.issue), [21, 22, 23]);
  assert.deepEqual(sweepOnce(env, issues, gh, NOW + 60000).launched, []);
  assert.deepEqual([...readLocks(env.dir).keys()].sort(), [21, 22, 23]);
});

test("AC-2391-10: WHEN the question is edited after its answer THEN the old answer no longer counts and it runs again", () => {
  const env = setup();
  const { gh } = fakeGh();
  const [first] = sweepOnce(env, [question(30)], gh).launched;
  runLaunched(env, first, gh, { report: goodReport() });
  assert.deepEqual(sweepOnce(env, [question(30)], gh, NOW + 60000).launched, []);
  const edited = question(30, { body: `${question(30).body}\n\nAlso: what about B?` });
  assert.deepEqual(sweepOnce(env, [edited], gh, NOW + 120000).launched.map((l) => l.issue), [30]);
});

test("AC-2391-11: WHEN main's head can't be read THEN the answer is unverified and makes no recommendation", () => {
  const env = setup();
  const { gh, comments } = fakeGh();
  const [launched] = sweepOnce(env, [question(31)], gh).launched;
  runLaunched(env, launched, gh, { report: goodReport(), sha: null });
  assert.match(comments().at(-1), /^Unverified: main's head could not be read/);
  assert.doesNotMatch(comments().at(-1), /Ship option B/);
});

test("AC-2391-12: WHEN the model returns nothing THEN the run comments, releases the label and is not relaunched", () => {
  const env = setup();
  const { gh, comments, calls } = fakeGh();
  const [launched] = sweepOnce(env, [question(32)], gh).launched;
  const out = runLaunched(env, launched, gh, { report: "   " });
  assert.equal(out.code, 1);
  assert.match(comments().at(-1), /^The research run stopped: the model returned an empty report/);
  assert.ok(calls.some((c) => c.args[0] === "-X" && c.args[1] === "DELETE" && c.args[2].endsWith("/labels/research%3Arunning")));
  assert.equal(readLocks(env.dir).get(32).status, "failed");
  assert.deepEqual(sweepOnce(env, [question(32)], gh, NOW + 60000).launched, []);
});

// #3208: synthetic lookup outputs, fed straight to the run. A private project name and record ref act as canaries.
const LEAD = { ref: "lib-7c1d", slug: "secret-topic", status: "draft", recheck: "2027-03-01", apps: ["app"] };
const looked = (rest) => () => ({ receipt: { state: rest.state }, revision: "cat-rev-41", ref: null, matches: [], ...rest });

function runWithLookup(n, lookup) {
  const env = setup();
  const { gh, comments } = fakeGh();
  const [launched] = sweepOnce(env, [question(n)], gh).launched;
  const out = runLaunched(env, launched, gh, { report: goodReport(), lookup });
  const entry = join(env.library, `cto-${n}-${revisionOf(question(n))}`);
  const brief = existsSync(entry) ? readFileSync(join(entry, "BRIEF.md"), "utf8") : "";
  return { ...out, brief, posted: comments().join("\n"), lock: readLocks(env.dir).get(n) };
}

test("AC-3208-3: WHEN coverage is incomplete or the only candidate is a draft THEN dispatch keeps the question open and records source status, applicability, target revision and recheck trigger privately", () => {
  const cases = {
    "draft only candidate": looked({ state: "hit", ref: LEAD.ref, matches: [{ ...LEAD, apps: ["Bluebird-internal"] }] }),
    "incomplete coverage": looked({ state: "unavailable", why: "catalogue incomplete: research/secret-topic.md has no row" }),
    "partial coverage hides a current hit": looked({ state: "hit", ref: "lib-9a0b", coverage: "partial", why: "one source unread", matches: [{ ...LEAD, ref: "lib-9a0b", status: "current" }] }),
  };
  for (const [name, lookup] of Object.entries(cases)) {
    const run = runWithLookup(40, lookup);
    // Kept open: the run researches instead of closing on the library.
    assert.equal(run.modelCalls, 1, name);
    assert.doesNotMatch(run.posted, /research library already answers/, name);
    assert.equal(run.lock.gaps > 0, true, name);
    // Recorded privately: each field of the gap is in the brief the library entry keeps.
    const line = run.brief.split("\n").find((l) => l.startsWith("- Source: ")) ?? "";
    for (const field of [/status: \S/, /applicability: \S/, new RegExp(`target revision: main @ ${SHA}`), /re-check: \S/, /cat-rev-41/]) assert.match(line, field, `${name}: ${field}`);
    assert.match(run.brief, /stays open/, name);
    // Never public: the posted summary carries none of it.
    for (const secret of ["lib-7c1d", "lib-9a0b", "secret-topic", "Bluebird-internal", "cat-rev-41", "draft", "coverage incomplete", "re-check"]) {
      assert.ok(!run.posted.includes(secret), `${name}: ${secret} posted`);
    }
    assert.match(run.posted, /^Ship option B\./, name);
  }
  // A draft lead's own fields reach the brief: its status, applicability and re-check date.
  const draft = runWithLookup(41, cases["draft only candidate"]);
  assert.match(draft.brief, /Source: lib-7c1d \(catalogue revision cat-rev-41\) · status: draft · applicability: served other projects only \(Bluebird-internal\)/);
  assert.match(draft.brief, /re-check: re-check due 2027-03-01, or when it is fact-checked/);
});

test("AC-3208-3: WHEN the lookup finds a current applicable record on complete coverage THEN it still closes with no model run", () => {
  const run = runWithLookup(42, looked({ state: "hit", ref: "lib-9a0b", matches: [{ ...LEAD, ref: "lib-9a0b", status: "current" }] }));
  assert.equal(run.modelCalls, 0);
  assert.match(run.posted, /^The research library already answers this question\. Library reference: `lib-9a0b`/);
  assert.equal(run.lock.kind, "library");
  // A confirmed miss is no gap: the brief carries no lead section.
  const miss = runWithLookup(43, MISS);
  assert.equal(miss.modelCalls, 1);
  assert.doesNotMatch(miss.brief, /Library leads/);
});
