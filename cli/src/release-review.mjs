// release-review: one verified comparison of two kit releases, plus each installation's own exceptions (#3619).
// Read-only. The canonical comparison is keyed by the integrity of both releases' bytes, never by version label, so
// a rebuilt release under the same version is a new comparison. Declared copies fold into their canonical source only
// once the target release shows every copy byte-identical to it; a copy that changed alone stays visible and fails
// verification. Each installation keeps its own .onrails.json: its local edits, alternative files, deletions, holds
// and refused operations come from the normal update planner (sync.mjs plan), which writes nothing.
import { existsSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { hash, toNative } from "./files.mjs";
import { loadKit } from "./kit.mjs";
import { plan, projectManifestName, readProjectManifest } from "./sync.mjs";

const MASTER = ".agents/skills/";
const MIRROR = ".claude/skills/";

/** Reads every core file of a loaded kit, checks its bytes against the kit's manifest and returns its integrity. */
export function verifyKit(kit) {
  const files = {}, drift = [];
  for (const path of Object.keys(kit.core).sort()) {
    const sha = hash(kit.readCore(path));
    files[path] = sha;
    if (sha !== kit.core[path]) drift.push({ path, why: "bundled bytes differ from the kit's manifest" });
  }
  // Pack files never reach update's plan, but they are release bytes too: a rebuilt pack is a new release.
  const packs = {};
  for (const [pack, { files: packFiles = {} } = {}] of Object.entries(kit.packs ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))) {
    for (const path of Object.keys(packFiles).sort()) {
      const sha = hash(kit.readPack(pack, path));
      packs[`${pack}:${path}`] = sha;
      if (sha !== packFiles[path]) drift.push({ path: `stacks/${pack}/${path}`, why: "bundled bytes differ from the kit's manifest" });
    }
  }
  const lines = [...Object.entries(files), ...Object.entries(packs).map(([key, sha]) => [`pack\0${key}`, sha])]
    .map(([path, sha]) => `${path}\0${sha}\n`).join("");
  return { version: kit.version, integrity: hash(Buffer.from(`${kit.version}\n${lines}`)), files, drift };
}

/** The comparison's cache key: both releases' integrity, so equal labels with different bytes never match. */
export const releaseKey = (from, to) => `${from.integrity}..${to.integrity}`;

/** True only when a stored review was made from exactly these release bytes. */
export function canReuse(review, fromKit, toKit) {
  return review?.release?.key === releaseKey(verifyKit(fromKit), verifyKit(toKit));
}

// Copy groups in kit paths: each .claude/skills file mirrors its .agents/skills master, and each declared copy
// [master, copy] (sync-copies.mjs COPIES, repo-relative) groups under its master, with the copy's mirror too.
function copyGroups(copies, paths) {
  const groups = new Map();
  const add = (source, member) => {
    if (!groups.has(source)) groups.set(source, new Set([source]));
    groups.get(source).add(member);
  };
  const posix = (p) => p.replaceAll("\\", "/");
  const mirrorOf = (p) => (p.startsWith(MASTER) ? MIRROR + p.slice(MASTER.length) : null);
  for (const [master, copy] of copies.map(([m, c]) => [posix(m), posix(c)])) {
    add(master, copy);
    if (mirrorOf(copy)) add(master, mirrorOf(copy));
    if (mirrorOf(master)) add(master, mirrorOf(master));
  }
  const grouped = new Set([...groups.values()].flatMap((s) => [...s]));
  for (const path of paths) {
    if (path.startsWith(MIRROR) && !grouped.has(path)) add(MASTER + path.slice(MIRROR.length), path);
  }
  return [...groups].map(([source, members]) => ({ source, members: [...members].sort() }));
}

const changeOf = (path, from, to) =>
  !(path in from.files) ? "added" : !(path in to.files) ? "removed" : from.files[path] !== to.files[path] ? "changed" : null;

// The canonical rows: one per changed path, with verified copies folded under their source.
function compare(from, to, copies) {
  const paths = [...new Set([...Object.keys(from.files), ...Object.keys(to.files)])].sort();
  const changed = new Map(paths.map((p) => [p, changeOf(p, from, to)]).filter(([, c]) => c));
  const folded = new Map(), drift = [];
  for (const { source, members } of copyGroups(copies, paths)) {
    const present = members.filter((m) => m in to.files || m in from.files);
    if (present.length < 2) continue;
    // The expected output: the source's bytes when the kit ships it, else the bytes most copies agree on.
    const shipped = present.filter((m) => m in to.files);
    const expected = source in to.files ? to.files[source] : majority(shipped.map((m) => to.files[m]));
    const bad = shipped.filter((m) => to.files[m] !== expected)
      .map((m) => ({ path: m, source, why: `differs from its source ${source} in the target release` }));
    // A group leaves the kit whole or not at all.
    if (shipped.length) bad.push(...present.filter((m) => !(m in to.files)).map((m) => ({ path: m, source, why: `removed while ${source} stays` })));
    if (bad.length) {
      drift.push(...bad); // unverified: every row of the group stays visible
      continue;
    }
    const rows = present.filter((m) => changed.has(m));
    if (rows.length < 2) continue;
    const head = rows.includes(source) ? source : rows[0];
    folded.set(head, rows.filter((m) => m !== head));
    for (const m of rows) if (m !== head) changed.delete(m);
  }
  const changes = [...changed].sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([path, change]) => ({ path, change, ...(folded.get(path)?.length ? { copies: folded.get(path) } : {}) }));
  return { changes, drift };
}

function majority(values) {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

// What the normal update would do in this installation that the release comparison doesn't already say.
// A recorded file that is missing is one the project removed: update leaves it out while the kit's copy is the one
// recorded, and adds it back once the kit changes it. Both are listed, so neither passes unseen.
function exceptions(actions, recorded) {
  const out = { localEdits: [], alternatives: [], deletions: [], holds: [], refused: [] };
  for (const a of actions) {
    if (a.alt) out.alternatives.push({ path: a.path, target: a.target, action: a.type });
    else if (["kept", "offer", "orphan", "merge"].includes(a.type)) out.localEdits.push({ path: a.target, action: a.type });
    else if (a.type === "left-deleted") out.deletions.push({ path: a.target, action: "stays removed" });
    else if (a.type === "add" && a.target in recorded) out.deletions.push({ path: a.target, action: "update adds it back: the kit changed it" });
    else if (a.type === "keep-workflow") out.holds.push({ path: a.target });
    else if (a.type === "refused") out.refused.push({ path: a.target, note: a.note });
  }
  return out;
}

function installation({ name, dir }, toKit, fromVersion) {
  const projectDir = resolve(dir);
  const manifestName = projectManifestName(projectDir);
  if (!manifestName) return { name, dir: projectDir, problem: "no kit record (.onrails.json)" };
  const record = readProjectManifest(projectDir);
  const recorded = record.files ?? {};
  const actions = plan(projectDir, toKit, recorded);
  return {
    name, dir: projectDir, base: record.kitVersion,
    record: { file: manifestName, integrity: hash(readFileSync(toNative(projectDir, manifestName))) },
    ...(record.kitVersion !== fromVersion ? { problem: `installed from v${record.kitVersion}, not v${fromVersion}` } : {}),
    exceptions: exceptions(actions, recorded),
  };
}

/**
 * One release comparison for fromKit -> toKit (loaded kits) and the exceptions of each installation
 * ({ name, dir }). copies: [master, copy] pairs, repo-relative. Returns ok: false on drift or a project problem.
 */
export function releaseReview({ fromKit, toKit, installations = [], copies = [] }) {
  const from = verifyKit(fromKit), to = verifyKit(toKit);
  const { changes, drift } = compare(from, to, copies);
  const bundled = [...from.drift.map((d) => ({ ...d, release: "from" })), ...to.drift.map((d) => ({ ...d, release: "to" }))];
  const projects = installations.map((i) => installation(i, toKit, from.version));
  const problems = [
    ...bundled.map((d) => `${d.path}: ${d.why} (${d.release} release)`),
    ...drift.map((d) => `${d.path}: ${d.why}`),
    ...projects.filter((p) => p.problem).map((p) => `${p.name}: ${p.problem}`),
  ];
  return {
    release: {
      from: { version: from.version, integrity: from.integrity },
      to: { version: to.version, integrity: to.integrity },
      key: releaseKey(from, to),
    },
    changes, drift: [...bundled, ...drift], projects, problems, ok: problems.length === 0,
  };
}

/** Prints a review: the release once, then each installation's exceptions. */
export function printReview(review, log = console.log) {
  const { from, to } = review.release;
  log(`Release v${from.version} (${from.integrity.slice(0, 12)}) -> v${to.version} (${to.integrity.slice(0, 12)})`);
  for (const c of review.changes) log(`  ${c.change} ${c.path}${c.copies ? ` (+${c.copies.length} verified copies)` : ""}`);
  if (!review.changes.length) log("  no file changes");
  for (const p of review.projects) {
    log(`\n${p.name}: ${p.problem ?? `from v${p.base}, record ${p.record.file}`}`);
    for (const [kind, rows] of Object.entries(p.exceptions ?? {})) {
      for (const r of rows) log(`  ${kind}: ${r.target ?? r.path}${r.action ? ` (${r.action})` : ""}${r.note ? ` (${r.note})` : ""}`);
    }
  }
  if (review.problems.length) log(`\nVerification FAILED:\n${review.problems.map((p) => `  - ${p}`).join("\n")}`);
  else log("\nVerified.");
  return review.ok ? 0 : 1;
}

// The declared copies live in the source checkout's scripts/sync-copies.mjs; an installed CLI has only the mirror rule.
const COPIES_FILE = fileURLToPath(new URL("../../scripts/sync-copies.mjs", import.meta.url));

/** onrails release-review --from <kit dir> [--to <kit dir>] [--json] [project dir...]. Exit 1 when verification fails. */
export async function releaseReviewCli(argv, { log = console.log } = {}) {
  const dirs = [], opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--from" || a === "--to") opts[a.slice(2)] = argv[++i];
    else if (a === "--json") opts.json = true;
    else if (a.startsWith("-")) return usage(log, `Unknown option: ${a}`);
    else dirs.push(a);
  }
  if (!opts.from) return usage(log, "--from <kit dir> is required: the kit/ folder of the release you upgrade from.");
  const copies = existsSync(COPIES_FILE) ? (await import(pathToFileURL(COPIES_FILE))).COPIES : [];
  const review = releaseReview({
    fromKit: loadKit(resolve(opts.from)), toKit: loadKit(opts.to ? resolve(opts.to) : undefined),
    installations: dirs.map((dir) => ({ name: basename(resolve(dir)), dir })), copies,
  });
  if (opts.json) {
    log(JSON.stringify(review, null, 2));
    return review.ok ? 0 : 1;
  }
  if (!copies.length) log("Declared copies: not in this install, so only .claude/skills mirrors are grouped.");
  return printReview(review, log);
}

function usage(log, why) {
  log(`${why}\nUsage: npx onrails release-review --from <kit dir> [--to <kit dir>] [--json] [project dir...]`);
  return 2;
}
