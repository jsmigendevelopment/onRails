#!/usr/bin/env node
// #4166: does Codex still pick onRails skills now that its first skill list shows only each skill's name and location
// (Codex CLI 0.176.0, 2026-12-10)? Ten task pairs, each run at the same effort: one prompt names the skill, one doesn't.
// A pick is the first `.agents/skills/<name>/SKILL.md` a run's commands open. The check passes when unnamed runs pick
// the right skill as often as named ones, or when the AGENTS.md Skills table names every skill an unnamed run missed.
// Usage:
//   node evals/skill-triggers/codex.mjs prompt <pair> named|unnamed   print one prompt
//   node evals/skill-triggers/codex.mjs run [--effort medium] [--out file]   opt-in: runs `codex exec` 20 times
//   node evals/skill-triggers/codex.mjs score <result.json> [AGENTS.md]   misses, wrong picks and the table check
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

const SKILL_PATH = /\.agents\/skills\/([a-z0-9-]+)\/SKILL\.md/;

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

/** The skill a run picked: the first SKILL.md its commands open, or "none". Text that only names a skill doesn't count. */
export function pick(jsonl) {
  for (const c of commands(jsonl)) {
    const m = c.replace(/\\/g, "/").match(SKILL_PATH);
    if (m) return m[1];
  }
  return "none";
}

const tally = (rows, arm) => ({
  right: rows.filter((r) => r[arm] === "right").length,
  misses: rows.filter((r) => r[arm] === "miss").length,
  wrong: rows.filter((r) => r[arm] === "wrong").length,
});

/** Each pair's two picks marked right, miss (no skill opened) or wrong (another skill), and the totals per arm. */
export function score(result) {
  const rows = pairs().map(({ id, expect, skill }) => {
    const got = result.picks?.[id] ?? {};
    const mark = (p) => (p === undefined ? "missing" : expect.includes(p) ? "right" : p === "none" ? "miss" : "wrong");
    return { id, skill, namedPick: got.named, unnamedPick: got.unnamed, named: mark(got.named), unnamed: mark(got.unnamed) };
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
  const picks = {};
  for (const p of pairs()) {
    picks[p.id] = {};
    for (const arm of ["named", "unnamed"]) {
      const r = spawnSync("codex", ["exec", "--json", "--sandbox", "read-only", "-c", `model_reasoning_effort="${effort}"`, "-C", ROOT, p[arm]],
        { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 600_000 });
      picks[p.id][arm] = pick(r.stdout ?? "");
      console.log(`${p.id} ${arm.padEnd(7)} ${picks[p.id][arm]}`);
    }
  }
  const result = { date: new Date().toISOString().slice(0, 10), codex: version, effort, picks };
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
  console.log(`named: ${c.named.right} right, ${c.named.misses} missed, ${c.named.wrong} wrong · unnamed: ${c.unnamed.right} right, ${c.unnamed.misses} missed, ${c.unnamed.wrong} wrong`);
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
