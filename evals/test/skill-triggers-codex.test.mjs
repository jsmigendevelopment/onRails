// #4166: Codex CLI 0.176.0 shows the model only each skill's name and location, so the opt-in pair test checks that
// onRails skills still get picked. These offline tests cover the fixture, how a pick is read from a transcript, and
// the scoring. The live run itself is `node evals/skill-triggers/codex.mjs run`; its results go to runs/.
// AC-4166-1: ten pairs of real prompts; the named prompt names the skill, the unnamed one is the prompt as written.
// AC-4166-2: a pick is the first SKILL.md a run's commands open, never a skill only named in text.
// AC-4166-3: scoring counts right picks, misses and wrong picks per arm, and lists the skills unnamed runs missed.
// AC-4166-4: the check passes on parity, or when the AGENTS.md Skills table names every missed skill, and needs the
// Codex version and the effort recorded.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { check, pairs, pick, score, tableSkills } from "../skill-triggers/codex.mjs";
import { descriptions, prompts } from "../skill-triggers/selector.mjs";

const AGENTS = readFileSync(fileURLToPath(new URL("../../AGENTS.md", import.meta.url)), "utf8");
const right = () => Object.fromEntries(pairs().map(({ id, skill }) => [id, { named: skill, unnamed: skill }]));
const result = (picks) => ({ codex: "codex-cli 0.176.0", effort: "medium", picks });

const ev = (command) => JSON.stringify({ type: "item.completed", item: { type: "command_execution", command } });
const say = (text) => JSON.stringify({ type: "item.completed", item: { type: "agent_message", text } });

test("AC-4166-1: WHEN the pairs load THEN there are ten real prompts and only the named one names its skill", () => {
  const list = pairs();
  assert.equal(list.length, 10);
  assert.equal(new Set(list.map((p) => p.id)).size, 10, "ids are unique");
  const known = Object.keys(descriptions("now"));
  const real = new Map(prompts().map((p) => [p.id, p.prompt]));
  for (const p of list) {
    assert.equal(p.unnamed, real.get(p.id), `${p.id}: the unnamed prompt is the real one`);
    assert.ok(known.includes(p.skill), `${p.id}: ${p.skill} is a skill`);
    assert.ok(p.named.startsWith(`Use the ${p.skill} skill. `) && p.named.endsWith(p.unnamed), `${p.id}: the named prompt adds only the name`);
    assert.doesNotMatch(p.unnamed, new RegExp(`\\b${p.skill} skill\\b`), `${p.id}: the unnamed prompt doesn't name it`);
  }
});

test("AC-4166-2: WHEN a transcript is read THEN the pick is the first SKILL.md a command opens", () => {
  const t = [say("I'll use the coordinate skill."), "not json", ev("ls docs"), ev("sed -n 1,80p .agents/skills/build/SKILL.md"), ev("cat .agents/skills/secrets/SKILL.md")].join("\n");
  assert.equal(pick(t), "build", "text naming a skill doesn't count; the first opened one does");
  assert.equal(pick([say("Use .agents/skills/idea/SKILL.md"), ev("git status")].join("\n")), "none");
  assert.equal(pick(JSON.stringify({ item: { command: ["bash", "-lc", "cat .agents\\skills\\back\\SKILL.md"] } })), "back", "argv commands and Windows paths count");
  assert.equal(pick(""), "none");
});

test("AC-4166-3: WHEN a run is scored THEN each arm's right picks, misses and wrong picks are counted", () => {
  const all = score(result(right()));
  assert.deepEqual([all.named, all.unnamed], [{ right: 10, misses: 0, wrong: 0 }, { right: 10, misses: 0, wrong: 0 }]);
  assert.equal(all.parity, true);
  assert.deepEqual(all.missed, []);

  const picks = right();
  picks.t09 = { named: "coordinate", unnamed: "none" };
  picks.t17 = { named: "test-by-hand-as-the-user", unnamed: "qa" };
  picks.t18 = { named: "secrets", unnamed: "diagnose" }; // either is expected for t18
  const s = score(result(picks));
  assert.deepEqual(s.unnamed, { right: 8, misses: 1, wrong: 1 });
  assert.deepEqual(s.named, { right: 10, misses: 0, wrong: 0 });
  assert.equal(s.parity, false);
  assert.deepEqual(s.missed, ["coordinate", "test-by-hand-as-the-user"]);

  const { t03, ...rest } = right();
  assert.equal(score(result(rest)).complete, false, "a missing pair makes the run incomplete");
});

test("AC-4166-4: WHEN a run is checked THEN parity or a table naming every missed skill passes", () => {
  assert.deepEqual([...tableSkills(AGENTS)].sort(), ["new"], "today's table names /new only");
  assert.equal(check(result(right()), AGENTS).pass, true, "parity passes");

  const picks = right();
  picks.t09 = { named: "coordinate", unnamed: "none" };
  const miss = check(result(picks), AGENTS);
  assert.equal(miss.pass, false);
  assert.deepEqual(miss.unlisted, ["coordinate"]);
  const table = AGENTS.replace("| `/new` | Requesting a change |", "| `/new` | Requesting a change |\n| `coordinate` | Starting or keeping the build loop |");
  assert.equal(check(result(picks), table).pass, true, "the table names the missed skill");

  const both = { ...picks, t04: { named: "none", unnamed: "none" } };
  assert.equal(check(result(both), table).pass, false, "a skill missed by both arms still has to be in the table");

  assert.equal(check({ picks: right() }, AGENTS).pass, false, "no Codex version or effort recorded");
  const { t01, ...rest } = right();
  assert.equal(check(result(rest), AGENTS).pass, false, "an incomplete run fails");
});
