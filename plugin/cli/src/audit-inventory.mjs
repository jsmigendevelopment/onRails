#!/usr/bin/env node
// One dependency inventory for reviewers (#3634 slice 2): the npm and Go versions each workspace and build target
// actually selects, with requested and resolved identity, integrity, replacement, route, use and evidence status.
// Offline and dependency-free: it reads manifests, package-lock.json and trusted `go list -m -json all` exports
// that were made elsewhere, and never installs, fetches, or runs a package script. The record contract is in
// .agents/skills/dependencies/references/inventory.md.
// Usage:  node audit-inventory.mjs <spec.json>   prints the inventory as JSON; exit 1 when it has a gap, 2 on bad input
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { goUses } from "./audit-inventory-go.mjs";
import { npmUses } from "./audit-inventory-npm.mjs";

const ADAPTERS = { npm: npmUses, go: goUses };

/** Evidence kinds a spec may supply for a use; anything else is a gap, never a silent match. */
export const EVIDENCE = ["import", "build", "shipped"];

const digest = (value) => `sha256:${createHash("sha256").update(JSON.stringify(value)).digest("hex")}`;

/**
 * The upstream evidence key of one use: what was built (ecosystem, name, selected version, integrity, replacement)
 * in which environment. Equal resolved environments share a key; the route, request and target never enter it.
 */
export function evidenceKey(use, env = null) {
  const { version, integrity } = use.resolved;
  return digest([use.ecosystem, use.name, version, integrity, use.replacement, use.form, env]);
}

/** Each consumer (target, name, use) and the sorted evidence keys it was built from. */
function consumers(inv) {
  const map = new Map();
  for (const u of inv.uses) {
    const id = JSON.stringify([u.target, u.name, u.use]);
    map.set(id, [...(map.get(id) ?? []), u.evidenceKey].sort());
  }
  return map;
}

/** The consumers whose evidence changed between two inventories: never every use of a package by its name alone. */
export function staleUses(before, after) {
  const was = consumers(before), now = consumers(after);
  const ids = new Set([...was.keys(), ...now.keys()]);
  return [...ids].filter((id) => JSON.stringify(was.get(id)) !== JSON.stringify(now.get(id))).sort()
    .map((id) => {
      const [target, name, use] = JSON.parse(id);
      return { target, name, use };
    });
}

/** Lock nodes no target reached, each with its reason: nothing in a lock is silently left out. */
function reconcile(locks) {
  const out = [];
  for (const [lock, { reached, workspaces, targets }] of locks) {
    for (const [key, entry] of Object.entries(lock.packages)) {
      if (!key || reached.has(key) || workspaces.has(key) || (entry.link && workspaces.has(entry.resolved))) continue;
      const name = key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length) || key;
      const reason = entry.extraneous ? "extraneous: installed, but no manifest asks for it" : "no route from any inventoried target";
      out.push({ target: targets.join(", "), ecosystem: "npm", name, version: entry.version ?? null, location: key, reason });
    }
  }
  return out;
}

/** Joins supplied import, build and shipped evidence to the uses; evidence with no resolved use is a gap. */
function join(inv, evidence, targets) {
  const supplied = new Set(evidence.map((e) => e.target));
  const matched = new Set();
  for (const u of inv.uses) {
    const hits = evidence.filter((e) => e.target === u.target && e.name === u.name && (e.version == null || e.version === u.resolved.version));
    hits.forEach((e) => matched.add(e));
    u.evidence = !supplied.has(u.target) ? "not supplied" : hits.length ? "observed" : "unobserved";
    u.observed = [...new Set(hits.map((e) => e.kind))].sort();
    if (hits.some((e) => e.generated === true)) u.generated = true;
  }
  for (const e of evidence) {
    const at = { target: e.target ?? null, name: e.name ?? null, kind: e.kind ?? null };
    if (!EVIDENCE.includes(e.kind)) inv.gaps.push({ ...at, reason: `unknown evidence kind "${e.kind}"` });
    else if (!targets.has(e.target)) inv.gaps.push({ ...at, reason: "evidence names a target the inventory has no entry for" });
    else if (!matched.has(e)) inv.gaps.push({ ...at, version: e.version ?? null, reason: `${e.kind} evidence names a use the inventory did not resolve` });
  }
}

/**
 * The inventory of every target in `spec`: { uses, gaps, exclusions, targets: { [name]: { digest, uses } } }.
 * `spec` is { targets: [{ name, ecosystem, workspace, env, npm | go }], evidence: [{ target, name, kind, version }] }.
 */
export function buildInventory(spec) {
  const inv = { uses: [], gaps: [], exclusions: [], targets: {} };
  const locks = new Map();
  for (const target of spec.targets ?? []) {
    const adapter = Object.hasOwn(ADAPTERS, target.ecosystem) ? ADAPTERS[target.ecosystem] : null;
    if (!adapter) {
      inv.gaps.push({ target: target.name, ecosystem: target.ecosystem ?? null, reason: `unsupported workspace format "${target.ecosystem}"` });
      continue;
    }
    const part = adapter(target);
    const uses = part.uses.map((u) => ({ ...u, evidenceKey: evidenceKey(u, target.env ?? null) }));
    inv.uses.push(...uses);
    inv.gaps.push(...part.gaps);
    inv.exclusions.push(...part.exclusions);
    inv.targets[target.name] = { digest: digest(uses.map((u) => `${u.name}\0${u.use}\0${u.evidenceKey}`).sort()), uses: uses.length };
    const lock = target.npm?.lock;
    if (part.reached && lock?.packages) {
      const seen = locks.get(lock) ?? { reached: new Set(), workspaces: new Set(), targets: [] };
      part.reached.forEach((k) => seen.reached.add(k));
      seen.workspaces.add(target.workspace ?? "");
      seen.targets.push(target.name);
      locks.set(lock, seen);
    }
  }
  inv.exclusions.push(...reconcile(locks));
  join(inv, Array.isArray(spec.evidence) ? spec.evidence : [], new Set(Object.keys(inv.targets)));
  return inv;
}

/** A spec file's targets with their files read, relative to the spec's folder and never outside it. */
export function loadSpec(path) {
  const base = dirname(resolve(path));
  const cache = new Map();
  const read = (file, json) => {
    const at = resolve(base, file);
    const rel = relative(base, at);
    if (isAbsolute(file) || rel.startsWith("..") || isAbsolute(rel)) throw new Error(`${file} is outside the spec folder`);
    if (!cache.has(at)) cache.set(at, json ? JSON.parse(readFileSync(at, "utf8")) : readFileSync(at, "utf8"));
    return cache.get(at);
  };
  const spec = JSON.parse(readFileSync(path, "utf8"));
  const targets = (spec.targets ?? []).map(({ files, ...t }) => {
    if (!files) return t;
    if (t.ecosystem === "npm") {
      const manifests = Object.fromEntries(Object.entries(files.manifests ?? {}).map(([ws, f]) => [ws, read(f, true)]));
      return { ...t, npm: { manifests, lock: files.lock ? read(files.lock, true) : undefined } };
    }
    if (t.ecosystem === "go") return { ...t, go: Object.fromEntries(Object.entries(files).map(([k, f]) => [k, read(f, false)])) };
    return t;
  });
  const evidence = typeof spec.evidence === "string" ? read(spec.evidence, true) : spec.evidence;
  return { targets, evidence };
}

function main(argv) {
  if (argv.length !== 1) {
    process.stderr.write("usage: node audit-inventory.mjs <spec.json>\n");
    return 2;
  }
  let inv;
  try {
    inv = buildInventory(loadSpec(argv[0]));
  } catch (err) {
    process.stderr.write(`audit-inventory: ${err.message}\n`);
    return 2;
  }
  process.stdout.write(`${JSON.stringify(inv, null, 2)}\n`);
  return inv.gaps.length ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
