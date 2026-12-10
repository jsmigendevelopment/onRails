#!/usr/bin/env node
// The catch-up merge's one fixed rule (#1741): a merge of main whose only conflict is plugin/cli/kit/manifest.json, the
// map of each kit file to its SHA-256 that cli/scripts/bundle.mjs writes, is merged per file, three ways.
//   manifest-merge.mjs <base> <ours> <theirs>   prints the merged JSON (ours is the branch, theirs is main)
//   manifest-merge.mjs --check <base-sha> <ours-sha> <theirs-sha> <merge-sha>
//       reads the file at the four commits through carry's isolated git, from the checkout this script sits in (main's,
//       as carry's), and exits 0 only when the merge's file is byte for byte the merged JSON.
// Per path in `core`, and per path within each name of `packs`, `addons` and `templates`: a key one side changed, added
// or removed takes that side's change, a key both changed the same way takes it, and a key both changed differently is
// a conflict. A name one side added or removed whole takes that side's change. `kitVersion` is main's, unless only the
// branch changed it. Exit 0: merged or matching. Exit 1: a per-file conflict, a mismatch, or a file that isn't the
// manifest's shape. Exit 2: a usage or git error. It parses the files as data and runs nothing from them.
import { readFileSync, realpathSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

/** The one path the rule covers, exactly: another folder, another case or a symlink there isn't the manifest. */
export const MANIFEST = "plugin/cli/kit/manifest.json";
const SECTIONS = ["packs", "addons", "templates"];
/** The top-level keys, in the order bundle.mjs writes them. */
const KEYS = ["kitVersion", "core", ...SECTIONS];
const HASH = /^[0-9a-f]{64}$/;
const OID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const SHA = /^[0-9a-f]{40}$/;
const USAGE = "usage: manifest-merge.mjs <base> <ours> <theirs> | --check <base-sha> <ours-sha> <theirs-sha> <merge-sha>";

const isMap = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isHashes = (v) => isMap(v) && Object.values(v).every((h) => typeof h === "string" && HASH.test(h));
// Own keys only: a path named like an Object.prototype member ("constructor") must read as absent, not inherited.
const own = (map, key) => (map !== undefined && Object.hasOwn(map, key) ? map[key] : undefined);
const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

/** The parsed manifest, or { why } it isn't the shape bundle.mjs writes. */
function parse(text, side) {
  let m;
  try {
    m = JSON.parse(text);
  } catch (error) {
    return { why: `${side} isn't JSON (${error.message})` };
  }
  if (!isMap(m) || Object.keys(m).length !== KEYS.length || !KEYS.every((k) => Object.hasOwn(m, k))) {
    return { why: `${side} doesn't have exactly the keys ${KEYS.join(", ")}` };
  }
  if (typeof m.kitVersion !== "string") return { why: `${side}'s kitVersion isn't a string` };
  if (!isHashes(m.core)) return { why: `${side}'s core isn't a map of path to a 64-hex SHA-256` };
  const bad = SECTIONS.find((s) => !isMap(m[s]) || !Object.values(m[s]).every(isHashes));
  return bad ? { why: `${side}'s ${bad} isn't a map of name to a map of path to a 64-hex SHA-256` } : { m };
}

/** Compares two paths the way bundle.mjs's walk() orders them: folder by folder, each name by sort(). */
function walkOrder(a, b) {
  const [x, y] = [a.split("/"), b.split("/")];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  }
  return x.length - y.length;
}

/**
 * Both sides' keys in one order: each side's own order kept, and where only one side has the next key, that key comes
 * before the next key both have. Two keys new on different sides at the same place go in walk() order.
 */
function order(ours, theirs) {
  const [inOurs, inTheirs, done, out] = [new Set(ours), new Set(theirs), new Set(), []];
  let [i, j] = [0, 0];
  const take = (key) => {
    done.add(key);
    out.push(key);
  };
  while (i < ours.length || j < theirs.length) {
    if (i < ours.length && done.has(ours[i])) i++;
    else if (j < theirs.length && done.has(theirs[j])) j++;
    else if (j >= theirs.length) take(ours[i++]);
    else if (i >= ours.length || ours[i] === theirs[j]) take(theirs[j++]);
    else if (!inTheirs.has(ours[i]) && !inOurs.has(theirs[j])) take(walkOrder(ours[i], theirs[j]) <= 0 ? ours[i++] : theirs[j++]);
    else if (!inTheirs.has(ours[i])) take(ours[i++]);
    else take(theirs[j++]);
  }
  return out;
}

/** The three-way merge of one map of path to hash: { map, clash }, clash naming each key both changed differently. */
function mergeHashes(base, ours, theirs, where) {
  const entries = [];
  const clash = [];
  for (const key of order(Object.keys(ours), Object.keys(theirs))) {
    const [b, o, t] = [own(base, key), own(ours, key), own(theirs, key)];
    let value;
    if (o === t) value = o;
    else if (o === b) value = t;
    else if (t === b) value = o;
    else {
      clash.push(`${where}${key}`);
      continue;
    }
    if (value !== undefined) entries.push([key, value]);
  }
  return { map: Object.fromEntries(entries), clash };
}

/** One of packs, addons or templates: per name, then per path within it. A name added or removed whole takes that side. */
function mergeSection(base, ours, theirs, section) {
  const entries = [];
  const clash = [];
  for (const name of order(Object.keys(ours), Object.keys(theirs))) {
    const [b, o, t] = [own(base, name), own(ours, name), own(theirs, name)];
    if (o !== undefined && t !== undefined) {
      const merged = mergeHashes(b ?? {}, o, t, `${section}.${name}: `);
      clash.push(...merged.clash);
      entries.push([name, merged.map]);
      continue;
    }
    const kept = o ?? t;
    if (b === undefined) entries.push([name, kept]);
    else if (!same(kept, b)) clash.push(`${section}.${name} (removed on one side, changed on the other)`);
  }
  return { map: Object.fromEntries(entries), clash };
}

/**
 * The rule's merge of three manifest texts (ours: the branch; theirs: main): { text }, two-space JSON with a final
 * newline in bundle.mjs's format, or { why } it can't merge (a per-file conflict, or a text that isn't the shape).
 */
export function mergeManifests(baseText, oursText, theirsText) {
  const sides = [["base", baseText], ["ours", oursText], ["theirs", theirsText]].map(([side, text]) => parse(text, side));
  const wrong = sides.find((s) => s.why);
  if (wrong) return { why: wrong.why };
  const [base, ours, theirs] = sides.map((s) => s.m);
  const kitVersion = ours.kitVersion !== base.kitVersion && theirs.kitVersion === base.kitVersion ? ours.kitVersion : theirs.kitVersion;
  const core = mergeHashes(base.core, ours.core, theirs.core, "core: ");
  const sections = SECTIONS.map((s) => mergeSection(base[s], ours[s], theirs[s], s));
  const clash = [...core.clash, ...sections.flatMap((s) => s.clash)];
  if (clash.length) return { why: `both sides changed ${clash.slice(0, 5).join(", ")}${clash.length > 5 ? ` and ${clash.length - 5} more` : ""} differently` };
  const [packs, addons, templates] = sections.map((s) => s.map);
  return { text: `${JSON.stringify({ kitVersion, core: core.map, packs, addons, templates }, null, 2)}\n` };
}

/**
 * Reads `git merge-tree --write-tree -z` output that exited 1. Returns { tree, stages: [base, ours, theirs] blob ids }
 * only when the manifest is the one conflicted path, a regular file (mode 100644) at all three stages, and every
 * message is git's "Auto-merging" note or the manifest's own content conflict. Anything else, or output it can't
 * read, is null: the merge stays a conflict.
 */
export function manifestConflict(out) {
  const parts = out.split("\0");
  if (!OID.test(parts[0])) return null;
  const stages = {};
  let i = 1;
  for (; i < parts.length && parts[i] !== ""; i++) {
    const entry = /^(\d{6}) ([0-9a-f]+) ([123])\t([\s\S]*)$/.exec(parts[i]);
    if (!entry || !OID.test(entry[2]) || entry[1] !== "100644" || entry[4] !== MANIFEST || stages[entry[3]]) return null;
    stages[entry[3]] = entry[2];
  }
  if (i >= parts.length || !stages[1] || !stages[2] || !stages[3]) return null;
  for (i++; i < parts.length && !(i === parts.length - 1 && parts[i] === ""); ) {
    if (!/^\d+$/.test(parts[i])) return null;
    const n = Number(parts[i]);
    const paths = parts.slice(i + 1, i + 1 + n);
    const type = parts[i + 1 + n];
    if (paths.length !== n || i + 2 + n >= parts.length) return null;
    const ownConflict = type === "CONFLICT (contents)" && n === 1 && paths[0] === MANIFEST;
    if (type !== "Auto-merging" && !ownConflict) return null;
    i += 3 + n;
  }
  return { tree: parts[0], stages: [stages[1], stages[2], stages[3]] };
}

/** `--check`: 0 when the merge's file is the rule's merge of the other three, 1 when not, 2 on a usage or git error. */
async function check(shas) {
  if (shas.length !== 4 || !shas.every((s) => SHA.test(s))) throw new Error(USAGE);
  // Loaded only here: insights-carry.mjs loads this file for its merge proof.
  const { checkoutOf, regularFileAt } = await import("./insights-carry.mjs");
  const root = checkoutOf(dirname(fileURLToPath(import.meta.url)));
  const files = shas.map((sha) => regularFileAt(root, sha, MANIFEST));
  const missing = shas.find((_, n) => files[n] === null);
  if (missing) return fail(`${MANIFEST} isn't a regular file at ${missing}`);
  const merged = mergeManifests(...files.slice(0, 3).map((f) => f.toString("utf8")));
  if (merged.why) return fail(merged.why);
  if (!Buffer.from(merged.text).equals(files[3])) return fail(`${MANIFEST} at ${shas[3]} isn't the rule's merge of the other three`);
  process.stdout.write(`${MANIFEST} at ${shas[3]} is the rule's merge\n`);
  return 0;
}

function fail(why) {
  process.stderr.write(`manifest-merge: ${why}\n`);
  return 1;
}

/** Runs the command line. Resolves to the exit code. */
export async function main(args) {
  try {
    if (args[0] === "--check") return await check(args.slice(1));
    if (args.length !== 3 || args.some((a) => a.startsWith("-"))) throw new Error(USAGE);
    const merged = mergeManifests(...args.map((file) => readFileSync(file, "utf8")));
    if (merged.why) return fail(merged.why);
    process.stdout.write(merged.text);
    return 0;
  } catch (error) {
    process.stderr.write(`manifest-merge: ${String(error.stderr || error.message).trim()}\n`);
    return 2;
  }
}

// No top-level await: --check loads insights-carry.mjs, which loads this file, and that must have finished loading.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
