#!/usr/bin/env node
// Keeps each decision's identity through edits, moves and partial replacements, and renders the compact pass summary
// (#3634 slice 1). A choice gets a UUIDv4 once and keeps it; its native aliases ("decision 43") and its locator follow
// it. A surviving alias needs no link; a new alias, a split or a combination needs an explicit link with its scope.
// Content similarity never joins two choices: a plausible match is recorded unresolved for review, and a choice that
// disappears stays as a tombstone. The map is private (.onrails/brain/identity.json), apart from the brain index.
// Rules: BlueprintLibrary research/au0-audit-pack, "Private file contract" and "Incremental selection and history".
// Usage:  node audit-lineage.mjs [repo] [--links <links.json>] [--findings <findings.json>] [--json] [--save]
//         prints the compact pass summary (--json: the lineage); --save writes the private map; exit 2 on bad input
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { unsafeFolder } from "./brain.mjs";
import { decisionChoices } from "./brain-index.mjs";
import { treeReader } from "./brain-read.mjs";

export const SCHEMA = 1;
/** The pass-gate report, lineage included, stays under this many lines (pass-gate.md, step 1). */
export const LIMIT = 40;
export const MAP_PATH = ".onrails/brain/identity.json";
/** Word overlap from which a vanished choice and a new one are a plausible match, for review only. */
const PLAUSIBLE = 0.5;
/** Statuses a structural link sets; they outrank a replacement's status. */
const RETIRED = new Set(["split", "combined"]);

const sorted = (obj) => Object.fromEntries(Object.keys(obj).sort().map((k) => [k, obj[k]]));
const words = (t) => new Set(String(t ?? "").toLowerCase().match(/[a-z0-9]+/g) ?? []);

function overlap(a, b) {
  const x = words(a), y = words(b);
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both);
}

function addPredecessor(entry, id, scope) {
  if (!entry.predecessors.some((p) => p.id === id && p.scope === scope)) entry.predecessors.push({ id, scope });
}

/**
 * The identity map at this revision. `previous` is the last map (or null), `choices` come from decisionChoices, and
 * `links` holds the explicit mappings: `same` [{alias, was}], `split` [{from, into: [{alias, scope}]}] and
 * `combine` [{into, from: [{alias, scope}]}]. Returns the map, its unresolved matches and the changes since `previous`.
 */
export function trace(previous, choices, links = {}, opts = {}) {
  const uuid = opts.uuid ?? randomUUID;
  const before = previous?.choices ?? {};
  const byAlias = new Map();
  for (const [id, c] of Object.entries(before)) {
    if (c.status === "deleted") continue;
    for (const a of c.aliases) byAlias.set(a, [...(byAlias.get(a) ?? []), id]);
  }
  const after = {}, unresolved = [], events = [], idOf = new Map(), fresh = new Set();
  const current = new Map(choices.map((c) => [c.alias, c]));

  const keep = (id, c, prev) => {
    after[id] = {
      aliases: [...new Set([...(prev?.aliases ?? []), c.alias])].sort(), locator: c.locator, rule: c.rule, owner: c.owner ?? null,
      status: RETIRED.has(prev?.status) ? prev.status : "active", predecessors: [...(prev?.predecessors ?? [])], replaced_parts: [],
    };
    idOf.set(c.alias, id);
    if (!prev) { fresh.add(id); events.push({ kind: "new", alias: c.alias, id }); return; }
    const what = [prev.locator !== c.locator && `moved from ${prev.locator}`, prev.rule !== c.rule && "reworded", !prev.aliases.includes(c.alias) && `was ${prev.aliases.join(", ")}`].filter(Boolean);
    if (what.length) events.push({ kind: "changed", alias: c.alias, id, detail: what.join("; ") });
  };
  const taken = (id) => Object.hasOwn(after, id);
  const resolveAlias = (alias) => idOf.get(alias) ?? ((byAlias.get(alias) ?? []).length === 1 ? byAlias.get(alias)[0] : null);

  for (const l of links.same ?? []) {
    const c = current.get(l.alias), ids = byAlias.get(l.was) ?? [];
    if (!c || ids.length !== 1 || taken(ids[0])) {
      const reason = !c ? "the mapped choice is not in this revision" : ids.length > 1 ? "the mapping matches more than one choice" : ids.length ? "the predecessor is already carried" : "the predecessor is unknown";
      unresolved.push({ alias: l.alias, was: l.was, reason, candidates: [...ids].sort() });
      continue;
    }
    keep(ids[0], c, before[ids[0]]);
  }
  for (const c of choices) {
    const ids = byAlias.get(c.alias) ?? [];
    if (idOf.has(c.alias) || ids.length !== 1) continue;
    if (!taken(ids[0])) keep(ids[0], c, before[ids[0]]);
    // A frozen table row stays after its choice moves to a file: it is the same choice under its old alias.
    else if (after[ids[0]].aliases.includes(c.alias)) idOf.set(c.alias, ids[0]);
  }

  const retire = new Map();
  const link = (alias, from, scope, how) => {
    const c = current.get(alias), source = resolveAlias(from);
    if (!c || !source || !scope) {
      unresolved.push({ alias, was: from, reason: `a ${how} needs its choice, its predecessor and a scope`, candidates: [] });
      return;
    }
    if (!idOf.has(alias)) keep(uuid(), c, null);
    addPredecessor(after[idOf.get(alias)], source, scope);
    retire.set(source, how === "split" ? "split" : "combined");
  };
  for (const s of links.split ?? []) for (const part of s.into ?? []) link(part.alias, s.from, part.scope, "split");
  for (const m of links.combine ?? []) for (const part of m.from ?? []) link(m.into, part.alias, part.scope, "combination");
  for (const c of choices) if (!idOf.has(c.alias)) keep(uuid(), c, null);

  for (const c of choices) {
    const me = idOf.get(c.alias);
    for (const r of c.replaces ?? []) {
      const target = idOf.get(`decision ${r.id}`);
      if (!target || target === me) continue;
      addPredecessor(after[me], target, r.scope === "full" ? "whole" : r.part ?? "a part");
      const old = after[target];
      if (r.scope === "full") old.status = "replaced";
      else {
        old.replaced_parts.push({ by: c.alias, part: r.part, kept: r.kept });
        if (old.status === "active") old.status = "active-in-part";
      }
    }
  }
  for (const [id, status] of retire) if (after[id]) after[id].status = status;
  for (const [id, now] of Object.entries(after)) {
    const was = before[id]?.status;
    if (was && was !== now.status && !events.some((e) => e.id === id)) events.push({ kind: "changed", alias: now.aliases.join(", "), id, detail: `was ${was}` });
  }

  for (const [id, prev] of Object.entries(before)) {
    if (taken(id)) continue;
    if (prev.status === "deleted") { after[id] = prev; continue; }
    const candidates = [...fresh].filter((f) => overlap(prev.rule, after[f].rule) >= PLAUSIBLE).flatMap((f) => after[f].aliases).sort();
    const alias = prev.aliases.join(", ");
    if (candidates.length) {
      after[id] = { ...prev, status: "unresolved" };
      unresolved.push({ alias, reason: "it vanished and only content resembles it; content alone is not identity", candidates });
    } else {
      after[id] = { ...prev, status: "deleted", deleted_in: opts.revision ?? null };
      events.push({ kind: "deleted", alias, id, detail: "tombstone kept" });
    }
  }
  // A first map is a baseline, as in the brain index: every choice is new, so there are no changes to report.
  return { schema: SCHEMA, revision: opts.revision ?? null, choices: sorted(after), unresolved, events: previous ? events : [] };
}

/** Every predecessor of `id`, nearest first, with the scope each link carries. */
export function ancestry(map, id) {
  const out = [], seen = new Set([id]), queue = [[id, 1]];
  while (queue.length) {
    const [at, depth] = queue.shift();
    for (const p of map.choices[at]?.predecessors ?? []) {
      out.push({ from: at, id: p.id, scope: p.scope, depth });
      if (!seen.has(p.id)) { seen.add(p.id); queue.push([p.id, depth + 1]); }
    }
  }
  return out;
}

const clip = (s, n = 90) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const RANK = { gap: 0, unresolved: 1, drift: 2, shortcut: 3, lineage: 4 };
const tally = (items) => {
  const n = {};
  for (const i of items) n[i.kind] = (n[i.kind] ?? 0) + 1;
  return Object.entries(n).sort((a, b) => (RANK[a[0]] ?? 9) - (RANK[b[0]] ?? 9)).map(([k, v]) => `${v} ${k}`).join(", ");
};

/**
 * The pass-gate report with its lineage supplement, under `limit` lines: gaps first, then unresolved matches, drift,
 * shortcuts and decision changes, each with its owner. What doesn't fit is counted by kind and owner on the last
 * line, never dropped silently. Only `what`, `where`, `fix` and `owner` are printed: raw evidence never is.
 */
export function passSummary({ findings = [], lineage = null } = {}, { limit = LIMIT } = {}) {
  const ownerOf = (id) => lineage?.choices[id]?.owner ?? "none";
  const items = findings.map((f) => ({
    kind: f.kind, owner: f.owner ?? "none",
    line: `[${f.kind}] ${clip(f.what)} · ${clip(f.where, 60)} → ${clip(f.fix)} · owner: ${f.owner ?? "none"}`,
  }));
  for (const u of lineage?.unresolved ?? []) {
    const owner = ownerOf(resolveIn(lineage, u.alias));
    const cands = u.candidates.length ? ` (candidates: ${clip(u.candidates.join(", "), 60)})` : "";
    items.push({ kind: "unresolved", owner, line: `[unresolved] ${clip(u.alias, 40)}: ${u.reason}${cands} · owner: ${owner} → map it or confirm the deletion` });
  }
  for (const e of lineage?.events ?? []) {
    if (e.kind === "new" && !lineage.choices[e.id]?.predecessors.length) continue;
    const status = lineage.choices[e.id]?.status;
    const detail = e.kind === "new" ? `new, from ${lineage.choices[e.id].predecessors.map((p) => `${lineage.choices[p.id]?.aliases[0] ?? p.id} (${p.scope})`).join(", ")}` : e.detail;
    items.push({ kind: "lineage", owner: ownerOf(e.id), line: `[lineage] ${clip(e.alias, 40)}: ${clip(detail, 120)}${status && status !== "active" ? ` · now ${status}` : ""} · owner: ${ownerOf(e.id)}` });
  }
  items.sort((a, b) => (RANK[a.kind] ?? 9) - (RANK[b.kind] ?? 9));
  const changes = items.filter((i) => i.kind === "lineage").length;
  const header = `Pass summary: ${findings.length} findings${findings.length ? ` (${tally(findings)})` : ""}; ${changes} decision changes, ${(lineage?.unresolved ?? []).length} unresolved`;
  const room = limit - 2;
  if (items.length <= room) return [header, ...items.map((i) => i.line)].join("\n");
  const shown = items.slice(0, room - 1), rest = items.slice(room - 1);
  const owners = [...new Set(rest.map((i) => i.owner))].sort();
  return [header, ...shown.map((i) => i.line), `+${rest.length} omitted: ${tally(rest)} · owners: ${clip(owners.join(", "), 160)}`].join("\n");
}

function resolveIn(lineage, alias) {
  for (const [id, c] of Object.entries(lineage.choices)) if (c.aliases.includes(alias) || c.aliases.join(", ") === alias) return id;
  return null;
}

function readJson(path, what) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new Error(`cannot read the ${what} ${path}: ${e.message}`);
  }
}

/** Writes the map, never through a link or into a folder git tracks, as the brain index does. */
function save(root, map) {
  const why = unsafeFolder(root) ?? (existsSync(join(root, MAP_PATH)) && lstatSync(join(root, MAP_PATH)).isSymbolicLink() ? `${MAP_PATH} is a link` : null);
  if (why) throw new Error(`not written, ${why}`);
  const fresh = !existsSync(join(root, ".onrails"));
  mkdirSync(join(root, ".onrails", "brain"), { recursive: true });
  if (fresh) writeFileSync(join(root, ".onrails", ".gitignore"), "*\n");
  const file = join(root, MAP_PATH);
  writeFileSync(`${file}.tmp`, `${JSON.stringify({ schema: map.schema, revision: map.revision, choices: map.choices }, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

function main(argv) {
  const opts = { flags: new Set(), args: [] };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--links" || argv[i] === "--findings") opts[argv[i].slice(2)] = argv[++i];
    else if (argv[i] === "--json" || argv[i] === "--save") opts.flags.add(argv[i]);
    else if (argv[i].startsWith("-")) return process.stderr.write(`audit-lineage: unknown option ${argv[i]}\n`), 2;
    else opts.args.push(argv[i]);
  }
  const root = resolve(opts.args[0] ?? ".");
  try {
    const reader = treeReader(root);
    const previous = existsSync(join(root, MAP_PATH)) ? readJson(join(root, MAP_PATH), "identity map") : null;
    const links = opts.links ? readJson(opts.links, "links file") : {};
    const raw = opts.findings ? readJson(opts.findings, "findings file") : [];
    const lineage = trace(previous, decisionChoices(reader), links, { revision: reader.revision });
    if (opts.flags.has("--save")) save(root, lineage);
    const out = opts.flags.has("--json") ? JSON.stringify(lineage, null, 2) : passSummary({ findings: Array.isArray(raw) ? raw : raw.findings ?? [], lineage });
    process.stdout.write(`${out}\n`);
    return 0;
  } catch (e) {
    process.stderr.write(`audit-lineage: ${e.message}\n`);
    return 2;
  }
}

/** True when node started this file, also through a symlink (as in audit-options.mjs). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv);
