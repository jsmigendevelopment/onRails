#!/usr/bin/env node
// #2068: the research library's machine-readable catalogue, research/index.json. One entry per dossier: its slug,
// question, decision, status, re-check date, the projects it served (apps) and its tags. research-lookup.mjs searches
// it, and the library's check fails when it has fallen behind the README index or the dossier files.
// Usage: node research-catalogue.mjs <library root>          rewrite research/index.json from research/README.md
//        node research-catalogue.mjs <library root> --check  exit 1 when the file on disk is out of date
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { parseIndex } from "./check-research.mjs";

export const SCHEMA = "research-catalogue/1";
const FILE = "index.json";
const LINK = /\[[^\]]*\]\(([^)\s]+)\.md\)/;
const TAGS = /^Tags: *(.+)$/im;

/** The folder that holds the dossiers: the manifest's report folder, or research/. */
export function researchDir(root) {
  try {
    const manifest = JSON.parse(readFileSync(join(root, "research-library.json"), "utf8"));
    const report = manifest?.layout?.report;
    if (typeof report === "string" && report.includes("/")) return join(root, dirname(report));
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  return join(root, "research");
}

/** An opaque, stable reference for a dossier: safe to cite where the library's name and slugs must not appear. */
export const refOf = (slug) => `r-${createHash("sha256").update(slug).digest("hex").slice(0, 10)}`;

const list = (text) => text.split(/[,;]/).map((t) => t.trim().toLowerCase()).filter(Boolean);

/** The dossier files on disk, by slug (README.md is the index, not a dossier). */
export function dossierSlugs(dir) {
  try {
    return readdirSync(dir).filter((n) => n.endsWith(".md") && n !== "README.md").map((n) => n.slice(0, -3)).sort();
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
}

/** The catalogue built from the README index and each dossier's `Tags:` line. */
export function buildCatalogue(root) {
  const dir = researchDir(root);
  const index = parseIndex(existsSync(join(dir, "README.md")) ? readFileSync(join(dir, "README.md"), "utf8") : "");
  const entries = (index?.rows ?? []).flatMap((row) => {
    const slug = LINK.exec(row.dossier)?.[1];
    if (!slug) return [];
    const path = join(dir, `${slug}.md`);
    const tags = existsSync(path) ? list(TAGS.exec(readFileSync(path, "utf8"))?.[1] ?? "") : [];
    return [{ slug, ref: refOf(slug), question: row.question, decision: row.decision, status: row.status.toLowerCase(),
      recheck: row["re-check"], apps: list(row.project ?? ""), tags }];
  }).sort((a, b) => a.slug.localeCompare(b.slug));
  const revision = createHash("sha256").update(JSON.stringify(entries)).digest("hex").slice(0, 12);
  return { schema: SCHEMA, revision, entries };
}

const text = (catalogue) => `${JSON.stringify(catalogue, null, 2)}\n`;

const SOURCE = "research-catalog/1";
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const count = (n) => (Number.isInteger(n) && n >= 0 ? n : null);
const inside = (p) => typeof p === "string" && p !== "" && !isAbsolute(p) && !normalize(p).split(/[\\/]/).includes("..");

/**
 * #3208: a library's own search index as a read-only source: a research-catalog/1 manifest beside its index.jsonl
 * (one record per line). read() returns { records, expected, revision } or { why }, and never writes a file. Expected
 * is the larger of the manifest's topic folders and records: a folder the index left out is a coverage gap.
 */
export function catalogSource(root, manifest = "catalog/manifest.json") {
  const at = join(root, manifest);
  return {
    name: SOURCE,
    read() {
      const meta = JSON.parse(readFileSync(at, "utf8"));
      if (meta?.schema !== SOURCE) return { why: `${manifest} is not a ${SOURCE} manifest` };
      const text = readFileSync(join(dirname(at), "index.jsonl"), "utf8");
      const want = meta.outputs?.["index.jsonl"];
      if (typeof want === "string" && sha256(text) !== want) return { why: "the configured catalogue does not match its manifest" };
      const records = text.split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));
      const counts = [count(meta.topic_folders), count(meta.records)].filter((n) => n !== null);
      return { records, expected: counts.length ? Math.max(...counts) : null,
        revision: typeof meta.source_sha256 === "string" ? meta.source_sha256.slice(0, 12) : null };
    },
  };
}

/**
 * The read-only source a library configures: research-library.json's `catalogue` (a manifest path, or { manifest }),
 * else catalog/manifest.json when the library has one. A path outside the library is refused. Null when there is none.
 */
export function configuredSource(root) {
  let path;
  try {
    const setting = JSON.parse(readFileSync(join(root, "research-library.json"), "utf8"))?.catalogue;
    path = typeof setting === "string" ? setting : setting?.manifest;
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  if (path !== undefined) return inside(path) ? catalogSource(root, path) : { name: SOURCE, read: () => ({ why: "the configured catalogue is outside the library" }) };
  return existsSync(join(root, "catalog", "manifest.json")) ? catalogSource(root) : null;
}

const strings = (value) => (Array.isArray(value) ? value.filter((v) => typeof v === "string") : []);

/** A source record as a catalogue entry. Its status is kept as given; a record with none is "unknown", never current. */
function entryOf(r) {
  return { slug: r.id, ref: refOf(r.id), question: String(r.question ?? r.title ?? ""), decision: String(r.decision ?? r.decision_fed ?? ""),
    status: typeof r.status === "string" && r.status.trim() ? r.status.trim().toLowerCase() : "unknown",
    recheck: r.recheck ?? r.recheck_on ?? null, recheck_if: strings(r.recheck_if), check: r.check ?? null, access: r.access ?? null,
    apps: strings(r.apps).map((a) => a.toLowerCase()), tags: strings(r.tags).map((t) => t.toLowerCase()),
    digest: [r.title, r.summary, ...strings(r.aliases)].filter((t) => typeof t === "string").join(" ") };
}

/**
 * The catalogue from a read-only source: { catalogue, dir, coverage } or { why }. Coverage is complete only when the
 * source states how many topics it holds and every one came back as a usable record, so a partial source is a gap to
 * report, never a miss, while a complete source with no records is a real zero.
 */
export function readSource(source, root) {
  let got;
  try {
    got = source.read();
  } catch {
    return { why: `the ${source.name} catalogue can't be read` };
  }
  if (got?.why) return { why: got.why };
  if (!Array.isArray(got?.records)) return { why: `the ${source.name} catalogue holds no records` };
  const usable = got.records.filter((r) => typeof r?.id === "string" && r.id);
  const entries = usable.map(entryOf).sort((a, b) => a.slug.localeCompare(b.slug));
  const expected = count(got.expected);
  const complete = expected !== null && usable.length === got.records.length && entries.length >= expected;
  const coverage = { source: source.name, complete, listed: entries.length, expected, missing: expected === null ? null : Math.max(expected - entries.length, 0) };
  const revision = typeof got.revision === "string" && got.revision ? got.revision : sha256(JSON.stringify(entries)).slice(0, 12);
  return { catalogue: { schema: SCHEMA, revision, entries, coverage }, dir: root, coverage };
}

/**
 * The catalogue on disk, checked: { catalogue } when it is readable and complete, else { why }. Complete means every
 * dossier file has an entry and every entry has a file, so a missing answer is a real miss, never a catalogue behind.
 * With no index.json, a configured read-only source answers instead (readSource), with its coverage; `source`
 * overrides the configured one. Nothing here writes.
 */
export function readCatalogue(root, { source } = {}) {
  const dir = researchDir(root);
  let catalogue;
  try {
    catalogue = JSON.parse(readFileSync(join(dir, FILE), "utf8"));
  } catch (error) {
    const configured = error.code === "ENOENT" ? source ?? configuredSource(root) : null;
    if (configured) return readSource(configured, root);
    return { why: error.code === "ENOENT" ? `no ${FILE} catalogue` : `${FILE} can't be read` };
  }
  if (catalogue?.schema !== SCHEMA || !Array.isArray(catalogue.entries) || typeof catalogue.revision !== "string") {
    return { why: `${FILE} is not a ${SCHEMA} catalogue` };
  }
  const files = dossierSlugs(dir) ?? [];
  const listed = new Set(catalogue.entries.map((e) => e?.slug));
  if (files.some((slug) => !listed.has(slug)) || [...listed].some((slug) => !files.includes(slug))) {
    return { why: "the catalogue has fallen behind the dossier files" };
  }
  return { catalogue, dir };
}

/** Problems for the library's check: the catalogue must match what the README index and dossiers build. */
export function catalogueProblems(root) {
  const path = join(researchDir(root), FILE);
  const want = text(buildCatalogue(root));
  const have = existsSync(path) ? readFileSync(path, "utf8").replaceAll("\r\n", "\n") : null;
  if (have === want) return [];
  return [`${FILE} is ${have === null ? "missing" : "out of date"}: run node scripts/research-catalogue.mjs .`];
}

function main([root, flag, ...extra]) {
  if (!root || extra.length || (flag && flag !== "--check")) {
    console.error("Usage: node research-catalogue.mjs <library root> [--check]");
    return 2;
  }
  if (flag) {
    const problems = catalogueProblems(root);
    for (const p of problems) console.error(`error: ${p}`);
    return problems.length ? 1 : 0;
  }
  const catalogue = buildCatalogue(root);
  writeFileSync(join(researchDir(root), FILE), text(catalogue));
  console.log(`catalogue: ${catalogue.entries.length} dossiers, revision ${catalogue.revision}`);
  return 0;
}

function isMainModule() {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
