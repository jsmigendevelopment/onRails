// Tests for scripts/lean/cto-replay.mjs (#3217): the invisible-CTO replay. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { blind, nominate, readDecisions, score } from "../../scripts/lean/cto-replay.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/cto-replay.mjs", import.meta.url));
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

const record = (id, date, decision) => `# Decision ${id}\n\n- **Date:** ${date}\n- **Decision:** ${decision}\n- **Options considered:** a; b\n- **Why:** test\n- **Originator:** AI pick, not reviewed\n`;

const QUESTIONS = {
  questions: [
    { id: "#1", asked_at: "2026-12-10T09:00:00Z", answered_at: "2026-12-10T10:00:00Z", question: "Where should builds record the actual model and effort?", answer: "In the insights record." },
    { id: "#2", asked_at: "2026-12-14T09:00:00Z", answered_at: "2026-12-14T12:00:00Z", question: "Where should a build record its actual model and effort?", answer: "In the insights record, per run." },
    { id: "#3", asked_at: "2026-12-15T09:00:00Z", answered_at: "2026-12-15T11:00:00Z", question: "Which relay decisions may an authenticated relay convey?", answer: "Ordinary decisions only." },
    { id: "#4", asked_at: "2026-12-16T09:00:00Z", question: "How should the promotion service advance green commits?", answer: "Through a pull request." },
  ],
};

test("AC-3217-1: nominate offers only sources from before the question, never its own or a later answer", () => {
  const decisions = [
    { id: "10-1", date: "2026-12-01", text: "Relay decisions an authenticated relay may convey are ordinary ones.", replaces: [] },
    { id: "11-1", date: "2026-12-16", text: "Green commits advance through the promotion service pull request.", replaces: [] },
  ];
  const window = { start: "2026-12-13T00:00:00Z", end: "2026-12-20T00:00:00Z" };
  const out = nominate(QUESTIONS, { decisions, ...window });
  assert.deepEqual(out.map((n) => n.id), ["#2", "#3", "#4"]);
  const [two, three, four] = out;
  assert.equal(two.prior.kind, "question");
  assert.equal(two.prior.id, "#1");
  assert.equal(two.prior.answer, "In the insights record.");
  assert.equal(three.prior.kind, "decision");
  assert.equal(three.prior.id, "10-1");
  // 11-1 is dated the day #4 was asked, so the replay can't know it: no lookahead.
  assert.equal(four.prior, null);
});

test("AC-3217-2: blind pairs hide which side is the prior answer, and the same seed gives the same order", () => {
  const noms = nominate(QUESTIONS, { start: "2026-12-13T00:00:00Z" });
  const first = blind(noms, "seed-1");
  assert.deepEqual(blind(noms, "seed-1"), first);
  assert.equal(first.pairs.length, 1);
  const [pair] = first.pairs;
  assert.deepEqual(Object.keys(pair).sort(), ["a", "b", "id", "question"]);
  assert.equal(JSON.stringify(first.pairs).includes("#1"), false, "the pairs never name the prior source");
  const k = first.key.find((x) => x.id === "#2");
  assert.equal(pair[k.prior], "In the insights record.");
  assert.equal(first.key.filter((x) => x.prior === null).length, 2);
  // Across many ids, both sides get used: the order isn't fixed.
  const many = Array.from({ length: 20 }, (_, i) => ({ id: `#${i}`, question: "q", answer: "now", prior: { kind: "question", id: "#0", date: "2026-12-01", answer: "then", superseded: false } }));
  const sides = new Set(blind(many, "s").key.map((x) => x.prior));
  assert.deepEqual([...sides].sort(), ["a", "b"]);
});

test("AC-3217-3: score kills the experiment under 20% genuine repeats", () => {
  const key = [
    { id: "#1", prior: "a", superseded: false },
    { id: "#2", prior: "b", superseded: false },
    ...Array.from({ length: 8 }, (_, i) => ({ id: `#n${i}`, prior: null })),
  ];
  const low = score(key, [{ id: "#1", same: true }, { id: "#2", same: false }]);
  assert.equal(low.repeats, 1);
  assert.equal(low.rate, 0.1);
  assert.equal(low.verdict, "kill");
  assert.match(low.reasons[0], /under 20%/);
  const enough = score(key, [{ id: "#1", same: true }, { id: "#2", same: true }]);
  assert.equal(enough.rate, 0.2);
  assert.equal(enough.verdict, "keep");
});

test("AC-3217-4: any reuse of a replaced decision, or one the grader flags, kills the experiment", () => {
  // Fixture ids from constants: decision-ids.test.mjs reads a literal citation as a real decision that must exist.
  const OLD = "5-1";
  const NEW = "6-1";
  const dir = tmp("onrails-cto-replay-");
  put(dir, `${OLD}.md`, record(OLD, "2026-12-01", "Builds record model in commit trailers."));
  put(dir, `${NEW}.md`, record(NEW, "2026-12-05", `Replaces decision ${OLD} for its trailer rule only. Builds record model and effort in insights.`));
  const decisions = readDecisions(dir);
  const noms = nominate({ questions: [{ id: "#9", asked_at: "2026-12-03T00:00:00Z", question: "Where do builds record model?", answer: "Insights." }] }, { decisions });
  assert.equal(noms[0].prior.id, OLD);
  assert.equal(noms[0].prior.superseded, true);
  const { key } = blind(noms, "x");
  const replaced = score(key, [{ id: "#9", same: true }]);
  assert.equal(replaced.verdict, "kill");
  assert.deepEqual(replaced.contradictions, ["#9"]);
  const flagged = score([{ id: "#8", prior: "a", superseded: false }], [{ id: "#8", same: true, contradicts: true }]);
  assert.equal(flagged.verdict, "kill");
  // A replaced decision the grader judged different was never reused: no contradiction.
  assert.deepEqual(score(key, [{ id: "#9", same: false }]).contradictions, []);
});

test("AC-3217-5: the command line runs nominate, blind and score end to end, and refuses incomplete grading", () => {
  const dir = tmp("onrails-cto-replay-cli-");
  put(dir, "questions.json", JSON.stringify(QUESTIONS));
  const noms = run("nominate", join(dir, "questions.json"), "--start", "2026-12-13T00:00:00Z");
  assert.equal(noms.status, 0, noms.stderr);
  put(dir, "noms.json", noms.stdout);
  const b = run("blind", join(dir, "noms.json"), "--seed", "s", "--pairs", join(dir, "pairs.json"), "--key", join(dir, "key.json"));
  assert.equal(b.status, 0, b.stderr);
  assert.match(b.stdout, /1 blind pairs, 2 with no prior answer/);
  put(dir, "none.json", "[]");
  const incomplete = run("score", join(dir, "key.json"), join(dir, "none.json"));
  assert.equal(incomplete.status, 2);
  assert.match(incomplete.stderr, /grading incomplete: no same true\|false for #2/);
  put(dir, "grades.json", JSON.stringify([{ id: "#2", same: true }]));
  const s = run("score", join(dir, "key.json"), join(dir, "grades.json"));
  assert.equal(s.status, 0, s.stderr);
  assert.match(s.stdout, /genuine repeats 1 \(33\.3%\)/);
  assert.match(s.stdout, /verdict: keep/);
  assert.equal(run("nominate").status, 2);
});
