#!/usr/bin/env node
// #2068: the research library's machine-readable catalogue, research/index.json. One entry per dossier: its slug,
// question, decision, status, re-check date, the projects it served (apps) and its tags. research-lookup.mjs searches
// it, and the library's check fails when it has fallen behind the README index or the dossier files.
// Usage: node research-catalogue.mjs <library root>          rewrite research/index.json from research/README.md
//        node research-catalogue.mjs <library root> --check  exit 1 when the file on disk is out of date
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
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

/**
 * The catalogue on disk, checked: { catalogue } when it is readable and complete, else { why }. Complete means every
 * dossier file has an entry and every entry has a file, so a missing answer is a real miss, never a catalogue behind.
 */
export function readCatalogue(root) {
  const dir = researchDir(root);
  let catalogue;
  try {
    catalogue = JSON.parse(readFileSync(join(dir, FILE), "utf8"));
  } catch (error) {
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
