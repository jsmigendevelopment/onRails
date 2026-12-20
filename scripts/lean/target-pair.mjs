#!/usr/bin/env node
// #3012 slice 4 (for #2481, #2482): shows which host changed its use of a kept skill. It compares two saved
// usage-by-target.mjs results, a before and an after period, matching the same host and skill on both sides. Invocations
// and file loads stay separate, and each host gets its own direction, so a rise on one host and an equal drop on the
// other stays visible even when the combined count does not move. It reads only the files it is given.
//   node scripts/lean/target-pair.mjs [--json] [--keep <classification.json>] <before> <after>
// Each result is the saved output of usage-by-target.mjs: its --json output, or its Markdown table. The optional
// classification table (the usage-classification.mjs format) limits the comparison to skills whose decision is keep.
// Without it, every skill in either result is compared. "(other)" is no kit skill and is left out, as in
// usage-classification.mjs.
// Evidence is never invented: a skill missing from one result, or a host missing from one result, is "missing" on that
// side (null counts, no direction) and listed under missing evidence. A count at zero is a measured zero.
// Example (run from the repo root): build was invoked once on Claude Code and twice on Codex before, three times on
// Claude Code and never on Codex after. The total stays 3, but each host's change shows.
//   node scripts/lean/usage-by-target.mjs --json --claude <before claude logs> --codex <before codex logs> > /tmp/before.json
//   node scripts/lean/usage-by-target.mjs --json --claude <after claude logs> --codex <after codex logs> > /tmp/after.json
//   echo '{"rows":[{"kind":"skill","name":"build","decision":"keep","reason":"r"}]}' > /tmp/keep.json
//   node scripts/lean/target-pair.mjs --keep /tmp/keep.json /tmp/before.json /tmp/after.json
//   # | build | Claude Code | 1 -> 3 (up +2) | ...   | build | Codex | 2 -> 0 (down -2) | ...
//   # Hidden in the total: build invocations moved between hosts, total unchanged
// Output holds skill names, host labels and counts only. Exit 0: report printed. Exit 2: bad arguments or bad input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { TARGETS } from "./usage-by-target.mjs";

const USAGE = "usage: target-pair.mjs [--json] [--keep <classification.json>] <before> <after>";
const MEASURES = ["invocations", "loads"];
const SIDES = ["before", "after"];
const OTHER = "(other)";

export class InputError extends Error {}

const count = (v, where) => {
  if (!Number.isInteger(v) || v < 0) throw new InputError(`${where}: expected a whole number`);
  return v;
};

/** Parsed saved result: { hosts: Set of host keys present, logs: { host: {files, lines} }, skills: Map name -> { host: {invocations, loads} } }. */
function fromJson(data, side) {
  if (!data || typeof data !== "object" || !data.skills || typeof data.skills !== "object") {
    throw new InputError(`${side}: expected the usage-by-target --json output ({ "logs": {}, "skills": {} })`);
  }
  const hosts = new Set(TARGETS.map((t) => t.key).filter((k) => data.logs?.[k] && typeof data.logs[k] === "object"));
  const logs = Object.fromEntries([...hosts].map((k) => [k, { files: data.logs[k].files ?? null, lines: data.logs[k].lines ?? null }]));
  const skills = new Map();
  for (const [name, row] of Object.entries(data.skills)) {
    if (name === OTHER) continue;
    const cells = {};
    for (const t of TARGETS) {
      if (!row?.[t.key]) continue;
      hosts.add(t.key);
      cells[t.key] = Object.fromEntries(MEASURES.map((m) => [m, count(row[t.key][m], `${side}: ${name}.${t.key}.${m}`)]));
    }
    skills.set(name, cells);
  }
  return { hosts, logs, skills };
}

/** The same, from the Markdown table usage-by-target.mjs prints. Host columns are found by their labels. */
function fromMarkdown(text, side) {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const at = lines.findIndex((l) => /^\| Skill \|/.test(l) && / invocations \|/.test(l));
  if (at === -1) throw new InputError(`${side}: no usage-by-target table`);
  const head = lines[at].split("|").slice(1, -1).map((c) => c.trim());
  const columns = {};
  for (const t of TARGETS) {
    const cols = MEASURES.map((m) => head.indexOf(`${t.label} ${m}`));
    if (cols.every((c) => c > 0)) columns[t.key] = cols;
  }
  const hosts = new Set(Object.keys(columns));
  const logs = {};
  const intro = lines.slice(0, at).find((l) => l.startsWith("Skill use by target, from "));
  for (const t of TARGETS) {
    const m = intro && new RegExp(`${t.label} (\\d+) log files \\((\\d+) lines\\)`).exec(intro);
    if (hosts.has(t.key)) logs[t.key] = m ? { files: Number(m[1]), lines: Number(m[2]) } : { files: null, lines: null };
  }
  const skills = new Map();
  for (const line of lines.slice(at + 2)) {
    if (!line.startsWith("|")) break;
    const cells = line.split("|").slice(1, -1).map((c) => c.trim());
    const name = cells[0];
    if (name === OTHER) continue;
    if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new InputError(`${side}: invalid skill row`);
    const row = {};
    for (const [key, cols] of Object.entries(columns)) {
      row[key] = Object.fromEntries(MEASURES.map((m, i) => {
        const raw = cells[cols[i]];
        if (!/^\d+$/.test(raw ?? "")) throw new InputError(`${side}: ${name} ${m}: expected a whole number`);
        return [m, Number(raw)];
      }));
    }
    skills.set(name, row);
  }
  return { hosts, logs, skills };
}

/** A saved result from its file text: JSON when it parses as JSON, otherwise the Markdown table. */
export function parseResult(text, side) {
  let data;
  try { data = JSON.parse(text); } catch { return fromMarkdown(text, side); }
  return fromJson(data, side);
}

/** Skill names whose decision is keep, from a classification table. Repeated or invalid skill rows are bad input. */
export function keepSkills(classification) {
  if (!classification || !Array.isArray(classification.rows)) throw new InputError('classification: expected { "rows": [] }');
  const seen = new Set();
  const keep = [];
  classification.rows.forEach((row, i) => {
    if (row?.kind !== "skill") return;
    if (typeof row.name !== "string" || row.name.trim() === "") throw new InputError(`classification.rows[${i}].name: expected a nonempty string`);
    if (!["keep", "enforce", "cut"].includes(row.decision)) throw new InputError(`classification.rows[${i}].decision: expected keep, enforce, cut`);
    if (seen.has(row.name)) throw new InputError(`classification.rows[${i}]: skill:${row.name} is classified twice`);
    seen.add(row.name);
    if (row.decision === "keep") keep.push(row.name);
  });
  return keep;
}

const direction = (delta) => (delta > 0 ? "up" : delta < 0 ? "down" : "same");

/** One measure on both sides. A null side means missing evidence: no delta and no direction. */
function change(before, after) {
  if (before === null || after === null) return { before, after, delta: null, direction: "missing" };
  return { before, after, delta: after - before, direction: direction(after - before) };
}

/**
 * The comparison of two parsed results. `skills` limits it to those names (the keep skills); without it, every skill
 * in either result. Per skill: each host's invocations and loads on both sides, and their total over the hosts.
 */
export function compareTargets(before, after, skills = null) {
  const sides = { before, after };
  const names = skills ?? [...new Set([...before.skills.keys(), ...after.skills.keys()])];
  const missing = [];
  for (const side of SIDES) {
    for (const t of TARGETS) if (!sides[side].hosts.has(t.key)) missing.push({ side, host: t.key });
  }
  const changed = [];
  const offset = [];
  const rows = {};
  for (const name of [...names].sort()) {
    for (const side of SIDES) if (!sides[side].skills.has(name)) missing.push({ side, skill: name });
    const value = (side, host, m) => sides[side].skills.get(name)?.[host]?.[m] ?? null;
    const row = {};
    for (const t of TARGETS) {
      row[t.key] = Object.fromEntries(MEASURES.map((m) => [m, change(value("before", t.key, m), value("after", t.key, m))]));
      for (const m of MEASURES) {
        const c = row[t.key][m];
        if (c.direction === "up" || c.direction === "down") changed.push({ skill: name, host: t.key, measure: m, direction: c.direction, delta: c.delta });
      }
    }
    const sum = (side, m) => {
      const vals = TARGETS.map((t) => value(side, t.key, m));
      return vals.includes(null) ? null : vals.reduce((a, b) => a + b, 0);
    };
    row.total = Object.fromEntries(MEASURES.map((m) => [m, change(sum("before", m), sum("after", m))]));
    for (const m of MEASURES) {
      const moved = TARGETS.some((t) => row[t.key][m].delta);
      if (moved && row.total[m].delta === 0) offset.push({ skill: name, measure: m });
    }
    rows[name] = row;
  }
  const logs = Object.fromEntries(SIDES.map((s) => [s, sides[s].logs]));
  return { logs, skills: rows, changed, offset, missing };
}

const label = (key) => TARGETS.find((t) => t.key === key).label;
const signed = (n) => (n > 0 ? `+${n}` : `${n}`);
const cell = (c) => (c.direction === "missing"
  ? `${c.before ?? "missing"} -> ${c.after ?? "missing"} (missing)`
  : `${c.before} -> ${c.after} (${c.direction} ${signed(c.delta)})`);

/** Markdown report: skill names, host labels and counts only. */
export function format(result) {
  const logText = (side) => {
    const hosts = TARGETS.filter((t) => result.logs[side][t.key]);
    if (hosts.length === 0) return `${side}: no hosts`;
    return `${side}: ${hosts.map((t) => `${t.label} ${result.logs[side][t.key].files ?? "?"} log files`).join(", ")}`;
  };
  const lines = [
    `Skill use by host, ${logText("before")}; ${logText("after")}.`,
    "",
    "| Skill | Host | Invocations | Loads |",
    "|---|---|---|---|",
  ];
  for (const [name, row] of Object.entries(result.skills)) {
    for (const t of TARGETS) lines.push(`| ${name} | ${t.label} | ${cell(row[t.key].invocations)} | ${cell(row[t.key].loads)} |`);
    lines.push(`| ${name} | Total | ${cell(row.total.invocations)} | ${cell(row.total.loads)} |`);
  }
  lines.push("");
  if (result.changed.length === 0) lines.push("Changed: none");
  for (const c of result.changed) lines.push(`Changed: ${c.skill} on ${label(c.host)}, ${c.measure} ${c.direction} ${signed(c.delta)}`);
  for (const o of result.offset) lines.push(`Hidden in the total: ${o.skill} ${o.measure} moved between hosts, total unchanged`);
  if (result.missing.length === 0) lines.push("Missing evidence: none");
  for (const m of result.missing) {
    lines.push(m.skill ? `Missing evidence: skill ${m.skill} is not in the ${m.side} result`
      : `Missing evidence: host ${label(m.host)} is not in the ${m.side} result`);
  }
  return `${lines.join("\n")}\n`;
}

function parseArgs(argv) {
  const opts = { json: false, keep: null, files: [] };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") opts.json = true;
    else if (argv[i] === "--keep" && argv[i + 1] && !argv[i + 1].startsWith("-")) opts.keep = argv[++i];
    else if (argv[i].startsWith("-")) throw new InputError(USAGE);
    else opts.files.push(argv[i]);
  }
  if (opts.files.length < 2) throw new InputError(`missing the ${opts.files.length === 0 ? "before and after results" : "after result"}; ${USAGE}`);
  if (opts.files.length > 2) throw new InputError(USAGE);
  return opts;
}

function main(argv) {
  try {
    const opts = parseArgs(argv);
    const read = (file, what) => {
      try { return readFileSync(file, "utf8"); } catch (e) {
        if (e?.code === "ENOENT") throw new InputError(`${what}: file not found`);
        throw e;
      }
    };
    let keep = null;
    if (opts.keep) {
      let table;
      try { table = JSON.parse(read(opts.keep, "classification")); } catch (e) {
        if (e instanceof SyntaxError) throw new InputError("classification: input is not valid JSON");
        throw e;
      }
      keep = keepSkills(table);
    }
    const [before, after] = SIDES.map((side, i) => parseResult(read(opts.files[i], `${side} result`), side));
    const result = compareTargets(before, after, keep);
    process.stdout.write(opts.json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    process.stderr.write(`target-pair: ${error.message}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
