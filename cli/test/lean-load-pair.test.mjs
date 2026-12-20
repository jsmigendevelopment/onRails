// #3012 slice 3: scripts/lean/load-pair.mjs joins two load-kinds results by kit skill. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const KINDS = fileURLToPath(new URL("../../scripts/lean/load-kinds.mjs", import.meta.url));
const SCRIPT = fileURLToPath(new URL("../../scripts/lean/load-pair.mjs", import.meta.url));
const read = (path) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: `/kit/.agents/skills/${path}` } }] } });
const node = (args) => spawnSync(process.execPath, args, { encoding: "utf8", env: safeEnv() });

/** Runs the real load-kinds.mjs over one synthetic session log and saves its --json result. */
function saved(dir, side, skills, reads) {
  for (const s of skills) put(dir, `${side}/skills/${s}/SKILL.md`, s);
  put(dir, `${side}/logs/session.jsonl`, `${reads.map(read).join("\n")}\n`);
  const out = node([KINDS, "--json", "--skills", join(dir, side, "skills"), join(dir, side, "logs")]);
  assert.equal(out.status, 0, out.stderr);
  put(dir, `${side}.json`, out.stdout);
  return { path: join(dir, `${side}.json`), report: JSON.parse(out.stdout) };
}

// ask: one entry read moves into a reference. build: two reference reads dropped. retro: only in the before kit.
// qa: in both kits, never read, so a measured zero.
function example() {
  const dir = tmp("onrails-lean-load-pair-");
  const before = saved(dir, "before", ["ask", "build", "qa", "retro"], [
    "ask/SKILL.md", "ask/SKILL.md", "ask/references/voice.md",
    "build/SKILL.md", "build/references/testing.md", "build/references/show-it.md",
    "retro/SKILL.md",
  ]);
  const after = saved(dir, "after", ["ask", "build", "qa"], [
    "ask/SKILL.md", "ask/references/voice.md", "ask/references/preflight.md",
    "build/SKILL.md",
  ]);
  return { dir, before, after };
}

const pair = (before, after, ...flags) => node([SCRIPT, "--json", ...flags, before, after]);

test("AC-12191103-1: a one-for-one shift, a net drop, a measured zero and an absent skill give exact values", () => {
  const { before, after } = example();
  const out = pair(before.path, after.path);
  assert.equal(out.status, 0, out.stderr);
  const result = JSON.parse(out.stdout);
  assert.deepEqual(result.files, { before: 1, after: 1 });
  const by = Object.fromEntries(result.skills.map((s) => [s.skill, s]));
  assert.deepEqual(Object.keys(by), ["ask", "build", "qa", "retro"]);
  assert.deepEqual(by.ask, {
    skill: "ask", before: { entry: 2, reference: 1, loads: 3 }, after: { entry: 1, reference: 2, loads: 3 },
    change: { entry: -1, reference: 1, loads: 0 }, reading: "moved to references", missing: [],
  });
  assert.deepEqual(by.build, {
    skill: "build", before: { entry: 1, reference: 2, loads: 3 }, after: { entry: 1, reference: 0, loads: 1 },
    change: { entry: 0, reference: -2, loads: -2 }, reading: "fewer reads", missing: [],
  });
  assert.deepEqual(by.qa, {
    skill: "qa", before: { entry: 0, reference: 0, loads: 0 }, after: { entry: 0, reference: 0, loads: 0 },
    change: { entry: 0, reference: 0, loads: 0 }, reading: "no change", missing: [],
  });
  assert.deepEqual(by.retro, {
    skill: "retro", before: { entry: 1, reference: 0, loads: 1 }, after: null,
    change: null, reading: "missing evidence", missing: ["retro is not in the after report"],
  });
});

test("AC-12191103-1: each side matches the existing load-kinds measurement for the same skill", () => {
  const { before, after } = example();
  const result = JSON.parse(pair(before.path, after.path).stdout);
  for (const s of result.skills) {
    for (const [side, saved] of [["before", before.report], ["after", after.report]]) {
      const row = saved.skills[s.skill];
      assert.deepEqual(s[side], row ? { entry: row.entry, reference: row.reference, loads: row.loads } : null, `${s.skill} ${side}`);
    }
  }
  assert.ok(!result.skills.some((s) => s.skill === "(other)"));
});

test("the text report keeps the entry and reference changes apart and names only kit skills and counts", () => {
  const { before, after } = example();
  const out = node([SCRIPT, before.path, after.path]);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^ask: entry 2 -> 1 \(-1\), reference 1 -> 2 \(\+1\), loads 3 -> 3 \(0\): moved to references$/m);
  assert.match(out.stdout, /^build: entry 1 -> 1 \(0\), reference 2 -> 0 \(-2\), loads 3 -> 1 \(-2\): fewer reads$/m);
  assert.match(out.stdout, /^retro: entry 1 -> missing, reference 0 -> missing, loads 1 -> missing: missing evidence: retro is not in the after report$/m);
  assert.doesNotMatch(out.stdout, /testing\.md|voice\.md|\/kit\//);
});

test("AC-12191103-2: a skill absent from the before report is missing evidence, not a rise from zero", () => {
  const { before, after } = example();
  const out = pair(after.path, before.path, "--skill", "retro");
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).skills, [{
    skill: "retro", before: null, after: { entry: 1, reference: 0, loads: 1 },
    change: null, reading: "missing evidence", missing: ["retro is not in the before report"],
  }]);
  const neither = JSON.parse(pair(before.path, after.path, "--skill", "nope").stdout).skills[0];
  assert.deepEqual(neither.missing, ["nope is not in the before report", "nope is not in the after report"]);
});

test("AC-12191103-2: a report that read no log files is missing evidence for every skill, not zero", () => {
  const { dir, before } = example();
  put(dir, "empty/skills/ask/SKILL.md", "a");
  mkdirSync(join(dir, "empty/logs"), { recursive: true });
  const empty = node([KINDS, "--json", "--skills", join(dir, "empty/skills"), join(dir, "empty/logs")]);
  assert.equal(empty.status, 0, empty.stderr);
  assert.deepEqual(JSON.parse(empty.stdout), { files: 0, skills: { ask: { loads: 0, entry: 0, reference: 0 }, "(other)": { loads: 0, entry: 0, reference: 0 } } });
  put(dir, "none.json", empty.stdout);
  const out = pair(before.path, join(dir, "none.json"), "--skill", "ask");
  assert.equal(out.status, 0, out.stderr);
  const [ask] = JSON.parse(out.stdout).skills;
  assert.equal(ask.after, null);
  assert.equal(ask.change, null);
  assert.deepEqual(ask.missing, ["the after report read no log files"]);
});

test("AC-12191103-2: a missing input file or a missing count names the side and exits 2", () => {
  const { dir, before } = example();
  const gone = pair(before.path, join(dir, "absent.json"));
  assert.equal(gone.status, 2);
  assert.match(gone.stderr, /after: input file not found/);
  put(dir, "partial.json", JSON.stringify({ files: 1, skills: { ask: { entry: 1, loads: 1 } } }));
  const partial = pair(join(dir, "partial.json"), before.path);
  assert.equal(partial.status, 2);
  assert.match(partial.stderr, /before\.skills\.ask\.reference: expected a whole number/);
  put(dir, "nofiles.json", JSON.stringify({ skills: {} }));
  assert.match(pair(before.path, join(dir, "nofiles.json")).stderr, /after\.files: expected a whole number/);
  put(dir, "bad-sum.json", JSON.stringify({ files: 1, skills: { ask: { entry: 1, reference: 1, loads: 3 } } }));
  assert.match(pair(join(dir, "bad-sum.json"), before.path).stderr, /loads 3 is not entry \+ reference/);
});

test("bad arguments exit 2", () => {
  assert.equal(node([SCRIPT]).status, 2);
  assert.equal(node([SCRIPT, "a.json"]).status, 2);
  assert.equal(node([SCRIPT, "--nope", "a.json", "b.json"]).status, 2);
  assert.equal(node([SCRIPT, "--skill", "(other)", "a.json", "b.json"]).status, 2);
});
