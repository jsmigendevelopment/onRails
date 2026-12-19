// #3096 slice 4: scripts/lean/docs-transition.mjs prices a retired skill's reads before the cut and its replacement
// guide's reads after it, each period against its own kit tree. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { LABEL, docsTransition, format } from "../../scripts/lean/docs-transition.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/docs-transition.mjs", import.meta.url));
const read = (path) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: `/kit/.agents/${path}` } }] } });
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });
const side = (entryReads, entryBytes, guideReads, guideBytes, unresolved = 0) => ({ entryReads, entryBytes, guideReads, guideBytes, unresolved });

/** Before tree: skill alpha (1000-byte entry, 300-byte reference). After tree: alpha retired into guide alpha-guide (600-byte README, 200-byte reference). */
function fixture(beforeLines, afterLines, { mapping = { alpha: "alpha-guide" } } = {}) {
  const dir = tmp("onrails-lean-docstransition-");
  put(dir, "before/skills/alpha/SKILL.md", "a".repeat(1000));
  put(dir, "before/skills/alpha/references/detail.md", "r".repeat(300));
  put(dir, "before/skills/beta/SKILL.md", "b".repeat(500));
  put(dir, "after/skills/beta/SKILL.md", "b".repeat(500));
  put(dir, "after/docs/alpha-guide/README.md", "g".repeat(600));
  put(dir, "after/docs/alpha-guide/references/deep.md", "d".repeat(200));
  put(dir, "map.json", JSON.stringify(mapping));
  if (beforeLines) put(dir, "logs-before/s1.jsonl", `${[...beforeLines, "$ echo private-log-text"].join("\n")}\n`);
  if (afterLines) put(dir, "logs-after/s1.jsonl", `${[...afterLines, "$ echo private-log-text"].join("\n")}\n`);
  return dir;
}

const args = (dir) => ["--mapping", join(dir, "map.json"), "--before", join(dir, "before"), "--after", join(dir, "after"),
  "--before-logs", join(dir, "logs-before"), "--after-logs", join(dir, "logs-after")];
const run = (dir, ...flags) => spawnSync(process.execPath, [SCRIPT, ...flags, ...args(dir)], { encoding: "utf8", env: safeEnv() });
const json = (dir) => {
  const out = run(dir, "--json");
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
};

test("AC-12-4: reads that move from the retired skill to its guide are priced per period against each own tree", () => {
  const r = json(fixture(
    [read("skills/alpha/SKILL.md"), bash("cat .agents/skills/alpha/SKILL.md"), read("skills/beta/SKILL.md")],
    [read("docs/alpha-guide/README.md"), bash("cat .agents/docs/alpha-guide/README.md"), read("skills/beta/SKILL.md")],
  ));
  assert.equal(r.label, LABEL);
  assert.deepEqual(r.sessions, { before: 1, after: 1 });
  assert.deepEqual(r.pairs.alpha, {
    guide: "alpha-guide", status: "measured", before: side(2, 2000, 0, 0), after: side(0, 0, 2, 1200),
    beforeBytes: 2000, afterBytes: 1200, netBytes: -800, replacementReads: 2, unresolved: 0,
  });
  // The cut is not credited with the 1200 bytes the replacement reads still cost: net is -800, never -2000.
  assert.equal(r.total.netBytes, -800);
  assert.equal(r.total.replacementReads, 2);
  assert.deepEqual(Object.keys(r.pairs), ["alpha"]); // unmapped beta stays out
});

test("AC-12-4: a reference read in each period is priced against its own tree, and the guide growing shows a positive net", () => {
  const r = json(fixture(
    [read("skills/alpha/references/detail.md")],
    [read("docs/alpha-guide/README.md"), read("docs/alpha-guide/references/deep.md")],
  ));
  assert.deepEqual([r.pairs.alpha.beforeBytes, r.pairs.alpha.afterBytes, r.pairs.alpha.netBytes, r.pairs.alpha.replacementReads], [300, 800, 500, 2]);
  const text = run(fixture([read("skills/alpha/references/detail.md")], [read("docs/alpha-guide/README.md"), read("docs/alpha-guide/references/deep.md")]));
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^\| alpha \| alpha-guide \| measured \| 1 \| 0 \| 300 \| 0 \| 2 \| 800 \| 500 \| 0 \|$/m);
  assert.match(text.stdout, /^Net reading cost: 500 bytes \(after 800 − before 300\), counting 2 replacement guide reads\. Unresolved: 0\.$/m);
  assert.doesNotMatch(text.stdout, /private|detail\.md|deep\.md|\/kit/);
});

test("AC-12-4: a read of a file absent from its own period's tree is unresolved, never priced from the other tree", () => {
  // The guide did not exist before the cut; the skill is gone after it. Neither read borrows the other tree's bytes.
  const r = json(fixture(
    [read("skills/alpha/SKILL.md"), read("docs/alpha-guide/README.md")],
    [read("skills/alpha/SKILL.md"), read("docs/alpha-guide/README.md"), read("docs/alpha-guide/../../../secret.md")],
  ));
  assert.deepEqual(r.pairs.alpha.before, side(1, 1000, 0, 0, 1));
  assert.deepEqual(r.pairs.alpha.after, side(0, 0, 1, 600, 2));
  assert.deepEqual([r.pairs.alpha.netBytes, r.pairs.alpha.unresolved], [-400, 3]);
});

test("AC-12-4: empty input is unavailable, never a zero or full saving", () => {
  const noReads = json(fixture([bash("ls")], [bash("ls")]));
  assert.equal(noReads.total.status, "unavailable");
  assert.equal(noReads.total.netBytes, null);
  assert.equal(noReads.pairs.alpha.netBytes, null);
  // An empty after period (no session at all): the before reads are not counted as eliminated.
  const dir = fixture([read("skills/alpha/SKILL.md")], undefined);
  mkdirSync(join(dir, "logs-after"));
  const empty = json(dir);
  assert.deepEqual(empty.sessions, { before: 1, after: 0 });
  assert.deepEqual([empty.total.status, empty.total.netBytes, empty.pairs.alpha.status], ["unavailable", null, "unavailable"]);
  // Contrast: an observed after session with no mapped read is a measured zero after side.
  const quiet = json(fixture([read("skills/alpha/SKILL.md")], [bash("ls")]));
  assert.deepEqual([quiet.total.status, quiet.total.netBytes], ["measured", -1000]);
  const t = run(fixture([bash("ls")], [bash("ls")]));
  assert.match(t.stdout, /^Net reading cost: unavailable \(a period has no session or no mapped read was priced\)\. Unresolved: 0\.$/m);
});

test("docsTransition and format agree on totals across two pairs and several sessions", () => {
  const dir = fixture([read("skills/alpha/SKILL.md")], [read("docs/alpha-guide/README.md")], { mapping: { alpha: "alpha-guide", beta: "beta-guide" } });
  put(dir, "after/docs/beta-guide/README.md", "x".repeat(700));
  put(dir, "logs-before/s2.jsonl", `${read("skills/beta/SKILL.md")}\n`);
  put(dir, "logs-after/s2.jsonl", `${read("docs/beta-guide/README.md")}\n${read("skills/beta/SKILL.md")}\n`);
  const r = docsTransition({ mapping: { alpha: "alpha-guide", beta: "beta-guide" }, beforeKit: join(dir, "before"), afterKit: join(dir, "after"),
    beforeLogs: [join(dir, "logs-before")], afterLogs: [join(dir, "logs-after")] });
  assert.deepEqual(r.sessions, { before: 2, after: 2 });
  assert.deepEqual([r.pairs.alpha.netBytes, r.pairs.beta.netBytes], [-400, 700]); // beta: 500 → 500 + 700 (skill kept and guide added)
  assert.deepEqual([r.total.beforeBytes, r.total.afterBytes, r.total.netBytes, r.total.replacementReads], [1500, 1800, 300, 2]);
  assert.match(format(r), /^Net reading cost: 300 bytes \(after 1800 − before 1500\), counting 2 replacement guide reads\. Unresolved: 0\.$/m);
});

test("bad arguments, a bad mapping and missing paths exit 2", () => {
  const opts = { encoding: "utf8", env: safeEnv() };
  const dir = fixture([], []);
  const with_ = (over) => {
    const a = args(dir);
    for (const [flag, value] of Object.entries(over)) a[a.indexOf(flag) + 1] = value;
    return spawnSync(process.execPath, [SCRIPT, ...a], opts);
  };
  assert.equal(spawnSync(process.execPath, [SCRIPT], opts).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--nope", ...args(dir)], opts).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT, ...args(dir).slice(0, 8)], opts).status, 2); // no after logs
  assert.match(with_({ "--before": join(dir, "nope") }).stderr, /kit folder does not exist/);
  assert.match(with_({ "--after-logs": join(dir, "absent") }).stderr, /does not exist/);
  for (const [body, message] of [["[]", /must be an object/], ["{}", /empty/], ["not json", /not JSON/], ['{"alpha":"../x"}', /plain skill and guide names/],
    ['{"alpha":"alpha-guide","beta":"alpha-guide"}', /one skill only/], ['{"private-name":"alpha-guide"}', /in neither tree/]]) {
    put(dir, "bad.json", body);
    const out = with_({ "--mapping": join(dir, "bad.json") });
    assert.equal(out.status, 2);
    assert.match(out.stderr, message);
    assert.doesNotMatch(out.stderr, /private-name/);
  }
});
