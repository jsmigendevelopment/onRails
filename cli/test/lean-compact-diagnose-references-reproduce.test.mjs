// #3250 slice 1 (M1): a symptom with no failing command loads diagnose's references/reproduce.md and climbs its
// ladder until the first rung goes red. On aimain every sentence but the opening safety line is pinned word for word by
// lean-task-diagnose-reproduce, so the cut is that one line: "Use your machine or test, with test data, never on
// production." becomes "Test data on your machine or test, never on production." Same test environment, same test
// data, same ban on production; every other byte stays, in the source and its host copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const SOURCE = ".agents/skills/diagnose/references/reproduce.md";
const MIRROR = ".claude/skills/diagnose/references/reproduce.md";
const bytes = (s) => Buffer.byteLength(s, "utf8");
const sha = (s) => createHash("sha256").update(s).digest("hex");

// The source on aimain before this slice (67b8c637): its UTF-8 bytes and sha256.
const BASE_BYTES = 1032;
const BASE_SHA = "ff033c8e5011f98a2bd17e7f7e54a45d3f5f528bcdb4a3f702854805548bf6fb";
const OLD_SAFETY = "Use your machine or test, with test data, never on production.";
const NEW_SAFETY = "Test data on your machine or test, never on production.";

/** The file with the cut undone. Equal to aimain when nothing else changed. */
const restore = (text) => text.replace(NEW_SAFETY, OLD_SAFETY);

const HEAD = [
  "# Reproduce: the ladder for a symptom with no failing command",
  // Test environment and test data, then the ban on production.
  "Test data",
  "on your machine or test",
  "never on production.",
  "Redact every token, key, cookie and email you capture or show (`<REDACTED>`).",
  "Climb in order. The first rung that goes red ends the search: go back to step 1 in `SKILL.md`, tighten it and meet its **Done when**.",
  "A rung stays green? Try the next.",
];
const RUNGS = [
  "1. a failing test at the nearest seam (the public interface the bug passes through), via `test`, or `test:e2e` for a flow;",
  "2. a script: `curl` against the dev server, or the CLI with a saved input, diffed against known-good output;",
  "3. a browser repro: the `qa` skill's Playwright setup, asserting on the page, console or network;",
  "4. a captured request or event (redacted), replayed through the code path;",
  "5. \"sometimes wrong\": run it 100 times or with random inputs; \"it worked last week\": hand the check to `git bisect run`;",
  "6. last resort: a script that tells the person what to click and records what they saw.",
];
const NONE_RED = "None goes red? Step 1's stop rule applies.";

/** What a reader reads when rung `n` is the first to go red: everything up to the end of that rung. 0: none goes red. */
function readTo(text, n) {
  if (!n) return text;
  const start = text.indexOf(`\n${n}. `);
  assert.ok(start >= 0, `rung ${n} is in the ladder`);
  const end = text.indexOf("\n", start + 1);
  return text.slice(0, end < 0 ? text.length : end + 1);
}
const route = (n) => (n ? [...HEAD, ...RUNGS.slice(0, n)] : [...HEAD, ...RUNGS, NONE_RED]);

/** Each item missing from `path` or out of order, as a sentence; empty when the path holds. */
function inOrder(path, items, what) {
  const out = [];
  let pos = -1;
  for (const item of items) {
    const i = path.indexOf(item, pos + 1);
    if (i < 0) out.push(`${what} ${path.includes(item) ? "has out of order" : "drops"} "${item}"`);
    else pos = i;
  }
  return out;
}

/** What any reader would miss, or a word the cut changed beyond the safety line; empty when the ladder holds. */
function problems(text) {
  const out = [];
  if (text.split(NEW_SAFETY).length !== 2) out.push("the safety line is missing or repeated");
  if (/real data|production data/.test(text)) out.push("the safety line allows real data");
  if (sha(restore(text)) !== BASE_SHA) out.push("a word was edited, added or dropped beyond the safety line");
  for (const n of [1, 5, 0]) out.push(...inOrder(readTo(text, n), route(n), `the rung-${n || "none"} route`));
  return out;
}

// Realistic prompt: "The cart total shows $0 after a coupon and there's no failing test yet. Reproduce it." A test on the
// cart API goes red at rung 1: the reader needs the safety line, redaction, the stop rule and rung 1, nothing below.
test("AC-12-1: WHEN a symptom has no failing command THEN the ordered ladder retains its first-failure stop, test environment and redaction requirements", () => {
  const text = read(SOURCE);
  assert.deepEqual(problems(text), []);
  const path = readTo(text, 1);
  assert.deepEqual(inOrder(path, route(1), "the rung-1 route"), []);
  for (const later of [...RUNGS.slice(1), NONE_RED]) assert.ok(!path.includes(later), `a red rung 1 never reads "${later}"`);
  // The stop rule and the safety line come before rung 1, so a red rung 1 needs nothing further down the list.
  assert.ok(text.indexOf(NEW_SAFETY) < text.indexOf("Climb in order.") && text.indexOf("Climb in order.") < text.indexOf(RUNGS[0]));
  // The route in: diagnose step 1 still loads this ladder only when no command goes red yet.
  assert.match(read(".agents/skills/diagnose/SKILL.md"), /No failing command yet\? Load `references\/reproduce\.md` and climb its ladder in order\./);
});

// Nearby alternative: "Search results are sometimes wrong; no test catches it." Rungs 1 to 4 stay green and 100 runs go
// red at rung 5. Every rung before it stays available, in order, and the six rungs stay numbered 1 to 6.
test("AC-12-1 alternative: WHEN rungs 1 to 4 stay green and a repeated run goes red THEN every earlier rung and the safety rules still come first", () => {
  const text = read(SOURCE);
  assert.deepEqual(inOrder(readTo(text, 5), route(5), "the rung-5 route"), []);
  assert.ok(!readTo(text, 5).includes(RUNGS[5]), "a red rung 5 never reads rung 6");
  assert.deepEqual(inOrder(text, route(0), "the none-red route"), []);
  assert.deepEqual([...text.matchAll(/^(\d)\. /gm)].map((m) => Number(m[1])), [1, 2, 3, 4, 5, 6]);
});

test("AC-12-1 catches: a shorter path that drops a required choice or instruction, or differing host copies", () => {
  const text = read(SOURCE);
  const cuts = [
    ["test data dropped", text.replace("Test data on your", "On your")],
    ["the test environment dropped", text.replace(" on your machine or test,", "")],
    ["the production ban dropped", text.replace(", never on production.", ".")],
    ["real data allowed", text.replace("Test data on", "Real data on")],
    ["redaction dropped", text.replace(" Redact every token, key, cookie and email you capture or show (`<REDACTED>`).", "")],
    ["the stop rule moved below rung 1", text.replace(/Climb in order\. (.*?\*\*Done when\*\*\.) /, "").replace(RUNGS[0], `${RUNGS[0]}\nThe first rung that goes red ends the search: go back to step 1 in \`SKILL.md\`, tighten it and meet its **Done when**.`)],
    ["the green rule dropped", text.replace(" A rung stays green? Try the next.", "")],
    ["a choice cut: `test:e2e` for a flow", text.replace(", or `test:e2e` for a flow", "")],
    ["a choice cut: `git bisect run`", text.replace("; \"it worked last week\": hand the check to `git bisect run`", "")],
    ["rungs out of order", text.replace(/^(2\. .*\n)(3\. .*\n)/m, "$2$1")],
    ["the last resort dropped", text.replace(`${RUNGS[5]}\n`, "")],
    ["the none-red rule dropped", text.replace(NONE_RED, "")],
  ];
  for (const [name, cut] of cuts) {
    assert.notEqual(cut, text, `${name}: the mutation applies`);
    assert.notDeepEqual(problems(cut), [], `${name} is caught`);
  }
  const mirror = read(MIRROR);
  assert.equal(mirror, text, "the .claude host copy matches the source");
  assert.notDeepEqual(problems(mirror.replace("in order.", "in  order.")), [], "a host copy that drifts by one space is caught");
});

test("AC-12-1 bytes: every route reads less than on aimain, by the safety line only; startup is not measured here", () => {
  const text = read(SOURCE);
  const base = restore(text);
  assert.equal(bytes(base), BASE_BYTES);
  const saved = bytes(OLD_SAFETY) - bytes(NEW_SAFETY);
  assert.ok(saved > 0);
  for (const n of [1, 5, 0]) {
    const before = bytes(readTo(base, n));
    const after = bytes(readTo(text, n));
    assert.equal(before - after, saved, `the rung-${n || "none"} route reads ${after} B, ${saved} B under aimain's ${before} B`);
  }
  assert.equal(bytes(read(MIRROR)), bytes(text), "the host copy has the same size");
  // Startup is separate: the startup measure still runs on its own and never counts this reference.
  const out = spawnSync(process.execPath, ["scripts/lean/context-size.mjs", "--json"], { cwd: new URL("../..", import.meta.url), encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  assert.ok(Array.isArray(JSON.parse(out.stdout).targets));
  assert.ok(!out.stdout.includes("diagnose/references/reproduce.md"), "reproduce.md is not startup context");
});
