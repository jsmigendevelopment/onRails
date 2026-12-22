#!/usr/bin/env node
// #4166: does Codex still pick onRails skills now that its first skill list shows only each skill's name and location
// (Codex CLI 0.176.0, 2026-12-10)? Ten task pairs, each run at the same effort: one prompt names the skill, one doesn't.
// #4171: a run records every `.agents/skills/<name>/SKILL.md` its commands open, in order. Its pick is the first one
// AGENTS.md doesn't tell every session to open (`ask`, unless `ask` is the expected skill). The check passes when
// unnamed runs pick the right skill as often as named ones, or when the AGENTS.md Skills table names every skill an
// unnamed run missed.
// Usage:
//   node evals/skill-triggers/codex.mjs prompt <pair> named|unnamed   print one prompt
//   node evals/skill-triggers/codex.mjs run [--effort medium] [--out file]   opt-in: runs `codex exec` 20 times
//   node evals/skill-triggers/codex.mjs score <result.json> [AGENTS.md]   misses, wrong and late picks, the table check
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { prompts } from "./selector.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const ROOT = join(HERE, "..", "..");

/** The ten pairs: each a real prompt from prompts.json, its expected skills, and the skill the named prompt names. */
export function pairs() {
  const { pairs: ids } = JSON.parse(readFileSync(join(HERE, "codex-pairs.json"), "utf8"));
  const byId = new Map(prompts().map((p) => [p.id, p]));
  return ids.map((id) => {
    const p = byId.get(id);
    if (!p) throw new Error(`codex-pairs.json names ${id}, which prompts.json lacks`);
    return { id, expect: p.expect, skill: p.expect[0], unnamed: p.prompt, named: `Use the ${p.expect[0]} skill. ${p.prompt}` };
  });
}

const SKILL_PATH = /\.agents\/skills\/([a-z0-9-]+)\/SKILL\.md/g;

/** Skills AGENTS.md tells every session to open first ("read `ask`'s ..."), so opening one says nothing about the pick. */
export const EVERY_SESSION = ["ask"];

/** The commands a `codex exec --json` transcript ran, in order. Any event object with a string `command` counts. */
export function commands(jsonl) {
  const out = [];
  const walk = (v) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== "object") return;
    if (typeof v.command === "string") out.push(v.command);
    else if (Array.isArray(v.command) && v.command.every((c) => typeof c === "string")) out.push(v.command.join(" "));
    Object.entries(v).forEach(([k, x]) => k !== "command" && walk(x));
  };
  for (const line of String(jsonl).split("\n")) {
    if (!line.trim()) continue;
    try { walk(JSON.parse(line)); } catch { /* a non-JSON line (a banner, a warning) has no command */ }
  }
  return out;
}

/** Every skill a run's commands open, in the order first opened. Text that only names a skill doesn't count. */
export function opened(jsonl) {
  const out = [];
  for (const c of commands(jsonl)) {
    for (const m of c.replace(/\\/g, "/").matchAll(SKILL_PATH)) if (!out.includes(m[1])) out.push(m[1]);
  }
  return out;
}

/** The pick from an opened list: the first skill not every session opens, or one of those when it is expected. */
export function pickOf(list, expect = []) {
  return list.find((s) => !EVERY_SESSION.includes(s) || expect.includes(s)) ?? "none";
}

/** The skill a run picked, read from its transcript, or "none". */
export function pick(jsonl, expect = []) {
  return pickOf(opened(jsonl), expect);
}

/** A run marked right, miss (no pick), late (a wrong pick, then the right skill) or wrong. */
export function mark(list, expect) {
  if (list === undefined) return "missing";
  const p = pickOf(list, expect);
  if (expect.includes(p)) return "right";
  if (p === "none") return "miss";
  return list.slice(list.indexOf(p) + 1).some((s) => expect.includes(s)) ? "late" : "wrong";
}

/** A pair's opened lists: the saved `opened` lists, or a #4166 result's single picks. */
function openedOf(result, id) {
  if (result.opened?.[id]) return result.opened[id];
  const got = result.picks?.[id] ?? {};
  const one = (p) => (p === undefined ? undefined : p === "none" ? [] : [p]);
  return { named: one(got.named), unnamed: one(got.unnamed) };
}

const tally = (rows, arm) => ({
  right: rows.filter((r) => r[arm] === "right").length,
  misses: rows.filter((r) => r[arm] === "miss").length,
  wrong: rows.filter((r) => r[arm] === "wrong").length,
  late: rows.filter((r) => r[arm] === "late").length,
});

/** Each pair's two picks marked right, miss, late or wrong, and the totals per arm. */
export function score(result) {
  const rows = pairs().map(({ id, expect, skill }) => {
    const got = openedOf(result, id);
    const pickFor = (list) => (list === undefined ? undefined : pickOf(list, expect));
    return {
      id, skill, namedOpened: got.named, unnamedOpened: got.unnamed,
      namedPick: pickFor(got.named), unnamedPick: pickFor(got.unnamed),
      named: mark(got.named, expect), unnamed: mark(got.unnamed, expect),
    };
  });
  const named = tally(rows, "named");
  const unnamed = tally(rows, "unnamed");
  const complete = rows.every((r) => r.named !== "missing" && r.unnamed !== "missing");
  const missed = [...new Set(rows.filter((r) => r.unnamed !== "right").map((r) => r.skill))].sort();
  return { rows, named, unnamed, complete, parity: complete && unnamed.right >= named.right, missed };
}

/** The skill names the AGENTS.md "## Skills" table names, in backticks, with or without a leading slash. */
export function tableSkills(agentsMd) {
  const section = String(agentsMd).split(/^## /m).find((s) => s.startsWith("Skills\n")) ?? "";
  const names = new Set();
  for (const line of section.split("\n").filter((l) => l.trim().startsWith("|"))) {
    for (const m of line.matchAll(/`\/?([a-z0-9-]+)`/g)) names.add(m[1]);
  }
  return names;
}

/** Passes when the run is complete, records its Codex version and effort, and unnamed runs match named ones or the
 * table names every skill an unnamed run missed. */
export function check(result, agentsMd) {
  const s = score(result);
  const listed = tableSkills(agentsMd);
  const unlisted = s.missed.filter((n) => !listed.has(n));
  const recorded = typeof result.codex === "string" && result.codex.length > 0 && typeof result.effort === "string";
  return { ...s, recorded, unlisted, pass: recorded && s.complete && (s.parity || unlisted.length === 0) };
}

function codexVersion() {
  const r = spawnSync("codex", ["--version"], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

function run(effort, out) {
  const version = codexVersion();
  if (!version) {
    console.error("codex isn't on PATH. Install Codex CLI 0.176.0 or later and sign in, then run this again.");
    return 2;
  }
  const opens = {};
  for (const p of pairs()) {
    opens[p.id] = {};
    for (const arm of ["named", "unnamed"]) {
      const r = spawnSync("codex", ["exec", "--json", "--sandbox", "read-only", "-c", `model_reasoning_effort="${effort}"`, "-C", ROOT, p[arm]],
        { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 600_000 });
      opens[p.id][arm] = opened(r.stdout ?? "");
      console.log(`${p.id} ${arm.padEnd(7)} ${pickOf(opens[p.id][arm], p.expect)}  (opened: ${opens[p.id][arm].join(", ") || "none"})`);
    }
  }
  const result = { date: new Date().toISOString().slice(0, 10), codex: version, effort, opened: opens };
  const file = out ?? join(HERE, "runs", `${result.date}-codex-${version.replace(/[^0-9.]+/g, "") || "unknown"}.json`);
  writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
  console.log(`saved ${file}`);
  return 0;
}

function report(file, agentsFile) {
  const result = JSON.parse(readFileSync(file, "utf8"));
  const c = check(result, readFileSync(agentsFile, "utf8"));
  for (const r of c.rows) console.log(`${r.id}  ${r.skill.padEnd(26)} named ${String(r.namedPick).padEnd(26)} ${r.named.padEnd(7)} unnamed ${String(r.unnamedPick).padEnd(26)} ${r.unnamed}`);
  console.log(`codex ${result.codex ?? "(not recorded)"}, effort ${result.effort ?? "(not recorded)"}`);
  console.log(`named: ${c.named.right} right, ${c.named.misses} missed, ${c.named.wrong} wrong, ${c.named.late} late · unnamed: ${c.unnamed.right} right, ${c.unnamed.misses} missed, ${c.unnamed.wrong} wrong, ${c.unnamed.late} late`);
  if (c.unlisted.length) console.log(`missed and not in the AGENTS.md Skills table: ${c.unlisted.join(", ")}`);
  console.log(c.pass ? "pass" : "fail");
  return c.pass ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, ...rest] = process.argv.slice(2);
  const flag = (name, dflt) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : dflt; };
  if (cmd === "prompt") {
    const p = pairs().find((x) => x.id === rest[0]);
    if (!p || !["named", "unnamed"].includes(rest[1])) { console.error("usage: codex.mjs prompt <pair id> named|unnamed"); process.exitCode = 2; }
    else console.log(p[rest[1]]);
  } else if (cmd === "run") {
    process.exitCode = run(flag("--effort", "medium"), flag("--out"));
  } else if (cmd === "score" && rest[0]) {
    process.exitCode = report(rest[0], rest[1] ?? join(ROOT, "AGENTS.md"));
  } else {
    console.error("usage: codex.mjs prompt <pair> named|unnamed | run [--effort medium] [--out file] | score <result.json> [AGENTS.md]");
    process.exitCode = 2;
  }
}
