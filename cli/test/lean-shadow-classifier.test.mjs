// Tests for scripts/lean/shadow-classifier.mjs (#3216): the shadow-mode local classifier. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { ABSTAIN, MIN_CASES, localLabel, route, score } from "../../scripts/lean/shadow-classifier.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/shadow-classifier.mjs", import.meta.url));
const run = (args, input) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv(), input });

const at = (i) => new Date(Date.UTC(2026, 11, 1 + (i % 7), 12)).toISOString();
const c = (i, truth, label, extra = {}) => ({ id: `c${i}`, at: at(i), truth, local: { label, ms: 100 }, ...extra });

/** n real cases over 7 days, each answered correctly as `bug` unless `make` says otherwise. */
const cases = (n, make = (i) => c(i, "bug", "bug")) => ({ cases: Array.from({ length: n }, (_, i) => make(i)) });

test("AC-3216-1: fewer than 500 real labelled cases enables nothing, and synthetic cases never count", () => {
  const few = score(cases(MIN_CASES - 1));
  assert.equal(few.verdict, "insufficient");
  assert.deepEqual(few.enabled, []);
  assert.match(few.reasons[0], /only 499 real labelled cases, need 500/);
  const padded = cases(MIN_CASES, (i) => c(i, "bug", "bug", i === 0 ? { synthetic: true } : {}));
  const s = score(padded);
  assert.equal(s.cases, MIN_CASES - 1);
  assert.equal(s.synthetic, 1);
  assert.equal(s.verdict, "insufficient");
  assert.equal(score(cases(MIN_CASES)).verdict, "keep");
});

test("AC-3216-2: precision is per enabled class, abstentions are explicit and never count against it", () => {
  // 400 correct bugs, 100 docs of which 3 are wrong (97%), and 50 abstentions on real features.
  const input = cases(550, (i) => {
    if (i < 400) return c(i, "bug", "bug");
    if (i < 500) return c(i, i < 403 ? "bug" : "docs", "docs");
    return c(i, "feature", ABSTAIN);
  });
  const s = score(input);
  assert.equal(s.abstained, 50);
  const by = Object.fromEntries(s.classes.map((x) => [x.name, x]));
  assert.equal(by.bug.precision, 1);
  assert.equal(by.docs.precision, 0.97);
  assert.equal(by.feature.predicted, 0);
  assert.equal(by.feature.precision, null);
  assert.deepEqual(s.enabled, ["bug"]);
});

test("AC-3216-3: a class below 98% precision auto-disables, and none passing kills the experiment", () => {
  const wrong = cases(MIN_CASES, (i) => c(i, i % 10 === 0 ? "docs" : "bug", "bug"));
  const s = score(wrong);
  assert.deepEqual(s.disabled, ["bug"]);
  assert.deepEqual(s.enabled, []);
  assert.equal(s.verdict, "kill");
  assert.match(s.reasons.at(-1), /no class reached 98% precision/);
  // Exactly at the bar stays on.
  const edge = cases(MIN_CASES, (i) => c(i, i < 10 ? "docs" : "bug", "bug"));
  assert.deepEqual(score(edge).enabled, ["bug"]);
  assert.equal(route({ label: "bug" }, s.enabled).reason, "disabled");
});

test("AC-3216-4: with the PC offline every case falls back to the script or cloud path", async () => {
  assert.deepEqual(route({ label: ABSTAIN, error: "offline" }, ["bug"]), { by: "fallback", reason: "offline" });
  assert.deepEqual(route({ label: ABSTAIN }, ["bug"]), { by: "fallback", reason: "abstained" });
  assert.deepEqual(route({ label: "bug" }, ["bug"]), { by: "local", label: "bug" });
  const refused = async () => { throw new TypeError("fetch failed"); };
  assert.deepEqual((({ label, error }) => ({ label, error }))(await localLabel("x", { classes: ["bug"], fetchImpl: refused })), { label: ABSTAIN, error: "offline" });
  const odd = async () => ({ ok: true, json: async () => ({ response: "maybe" }) });
  assert.equal((await localLabel("x", { classes: ["bug"], fetchImpl: odd })).error, "unknown label");
  const good = async () => ({ ok: true, json: async () => ({ response: " Bug.\n" }) });
  assert.equal((await localLabel("x", { classes: ["bug"], fetchImpl: good })).label, "bug");
  // A real refused connection, through the command line: port 1 on loopback has no listener.
  const r = run(["classify", "--classes", "bug,docs", "--url", "http://127.0.0.1:1", "--timeout", "1000"], "a bug report");
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.label, ABSTAIN);
  assert.equal(out.error, "offline");
  // Offline cases are counted, and avoid no cloud call.
  const s = score(cases(MIN_CASES, (i) => (i < 20 ? c(i, "bug", ABSTAIN, { local: { label: ABSTAIN, error: "offline" } }) : c(i, "bug", "bug"))));
  assert.equal(s.offline, 20);
  assert.equal(s.avoided, MIN_CASES - 20);
});

test("AC-3216-5: avoided cloud calls are counted per day across the 7-day window", () => {
  const s = score(cases(MIN_CASES + 4, (i) => c(i, "bug", i % 2 ? "bug" : ABSTAIN)));
  assert.equal(s.days, 7);
  assert.equal(Object.keys(s.avoidedByDay).length, 7);
  assert.equal(s.avoided, (MIN_CASES + 4) / 2);
  assert.equal(Object.values(s.avoidedByDay).reduce((a, b) => a + b, 0), s.avoided);
  const short = score({ cases: Array.from({ length: MIN_CASES }, (_, i) => ({ ...c(i, "bug", "bug"), at: "2026-12-01T10:00:00Z" })) });
  assert.equal(short.verdict, "insufficient");
  assert.match(short.reasons.join("; "), /covers 1 days, need 7/);
  assert.equal(short.avoided, 0);
});

test("AC-3216-6: the command line scores a shadow log and refuses bad input without echoing it", () => {
  const dir = tmp("onrails-shadow-classifier-");
  put(dir, "shadow.json", JSON.stringify(cases(MIN_CASES)));
  const ok = run(["score", join(dir, "shadow.json")]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /real cases 500 over 7 days/);
  assert.match(ok.stdout, /bug: precision 100% \(500\/500\) enabled/);
  assert.match(ok.stdout, /verdict: keep/);
  put(dir, "bad.json", JSON.stringify({ cases: [{ id: "c1", at: "2026-12-01", local: { label: "bug" }, note: "private text" }] }));
  const bad = run(["score", join(dir, "bad.json")]);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /case c1: missing truth/);
  assert.equal(bad.stderr.includes("private text"), false);
  // A case logged twice must not count twice toward the 500.
  const twice = cases(MIN_CASES);
  twice.cases[1].id = twice.cases[0].id;
  put(dir, "twice.json", JSON.stringify(twice));
  const dup = run(["score", join(dir, "twice.json")]);
  assert.equal(dup.status, 2);
  assert.match(dup.stderr, /case c0: logged twice/);
  assert.equal(run(["nope"]).status, 2);
});
