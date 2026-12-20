import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { tmp } from "./helpers.mjs";

const scripts = fileURLToPath(new URL("../../.agents/skills/research/scripts/", import.meta.url));
const { catalogSource, configuredSource, readCatalogue, readSource } = await import(join(scripts, "research-catalogue.mjs"));

const RECORDS = [
  { id: "auth-provider", title: "Sign-in", question: "Which auth provider should the app use?", decision_fed: "Clerk", status: "reviewed", recheck_on: "2027-03-01", recheck_if: ["Clerk changes pricing"], apps: ["onrails"], tags: ["auth"], aliases: ["login"] },
  { id: "edge-database", title: "Edge storage", question: "Which database fits an edge app?", summary: "D1 looks right. Draft, not fact-checked.", status: "draft", recheck_on: "2027-02-01", tags: ["storage"] },
  { id: "queue-choice", title: "Queues", question: "Which queue should jobs use?" },
];

/** Every file under a folder, by relative path, with its bytes: the before/after picture of a read-only read. */
function snapshot(root, base = root, out = {}) {
  for (const name of readdirSync(root)) {
    const path = join(root, name);
    if (statSync(path).isDirectory()) snapshot(path, base, out);
    else out[path.slice(base.length + 1)] = readFileSync(path, "utf8");
  }
  return out;
}

/** A synthetic read-only source; `expected` is how many topics it says it holds. */
const synthetic = (records, expected) => ({ name: "synthetic", read: () => ({ records, expected, revision: "rev-1" }) });

/** A library with no research/index.json: dossier-less, like a library whose own search index is the catalogue. */
function bare() {
  const root = tmp("catalogue-provider-");
  mkdirSync(join(root, "research", "auth-provider"), { recursive: true });
  writeFileSync(join(root, "research", "auth-provider", "REPORT.md"), "# Sign-in\n");
  return root;
}

/** Writes a research-catalog/1 index and manifest under `dir` (relative to root). */
function writeCatalog(root, records, { dir = "catalog", topics = records.length, tamper = false } = {}) {
  mkdirSync(join(root, dir), { recursive: true });
  const text = records.map((r) => JSON.stringify(r)).join("\n") + "\n";
  writeFileSync(join(root, dir, "index.jsonl"), text);
  const hash = createHash("sha256").update(tamper ? `${text}x` : text).digest("hex");
  writeFileSync(join(root, dir, "manifest.json"), JSON.stringify({ schema: "research-catalog/1", topic_folders: topics, records: records.length,
    source_sha256: "abcdef0123456789", outputs: { "index.jsonl": hash } }));
}

test("AC-3208-2: WHEN a configured read-only source provides records without a local index.json THEN the catalogue reader preserves their status and distinguishes incomplete coverage from zero matches", () => {
  const root = bare();
  const before = snapshot(root);

  const full = readCatalogue(root, { source: synthetic(RECORDS, 3) });
  assert.deepEqual(full.catalogue.entries.map((e) => [e.slug, e.status]), [["auth-provider", "reviewed"], ["edge-database", "draft"], ["queue-choice", "unknown"]],
    "a draft stays a draft and a record with no status is unknown, never current");
  assert.deepEqual(full.coverage, { source: "synthetic", complete: true, listed: 3, expected: 3, missing: 0 });
  assert.equal(full.catalogue.revision, "rev-1");
  const auth = full.catalogue.entries[0];
  assert.equal(auth.decision, "Clerk");
  assert.equal(auth.recheck, "2027-03-01");
  assert.deepEqual(auth.recheck_if, ["Clerk changes pricing"]);
  assert.match(auth.digest, /login/, "aliases and the summary are searchable through the digest");

  const partial = readCatalogue(root, { source: synthetic(RECORDS.slice(0, 2), 5) });
  assert.equal(partial.catalogue.entries.length, 2, "the readable records still come back");
  assert.deepEqual(partial.coverage, { source: "synthetic", complete: false, listed: 2, expected: 5, missing: 3 });

  const zero = readCatalogue(root, { source: synthetic([], 0) });
  assert.deepEqual(zero.catalogue.entries, []);
  assert.equal(zero.coverage.complete, true, "a complete source with no records is a real zero");

  const empty = readCatalogue(root, { source: synthetic([], 4) });
  assert.deepEqual(empty.catalogue.entries, []);
  assert.equal(empty.coverage.complete, false, "an empty answer from a source that holds topics is a gap, not a zero");
  assert.equal(empty.coverage.missing, 4);

  const unstated = readSource(synthetic(RECORDS, undefined), root);
  assert.equal(unstated.coverage.complete, false, "a source that doesn't say what it holds can't prove absence");
  const broken = readSource(synthetic([...RECORDS, { title: "no id" }], 4), root);
  assert.equal(broken.coverage.complete, false, "a record the reader can't use is a gap");
  assert.equal(readSource({ name: "down", read: () => { throw new Error("offline"); } }, root).why, "the down catalogue can't be read");

  assert.deepEqual(snapshot(root), before, "reading never writes a file, and never an index.json");
});

test("AC-3208-2: WHEN the library configures its research-catalog/1 index THEN the reader uses it read-only, with its coverage", () => {
  const root = bare();
  writeCatalog(root, RECORDS, { dir: "search", topics: 5 });
  writeFileSync(join(root, "research-library.json"), JSON.stringify({ schema: "research-library/1", catalogue: { manifest: "search/manifest.json" } }));
  const before = snapshot(root);
  const read = readCatalogue(root);
  assert.equal(read.catalogue.entries.length, 3);
  assert.equal(read.catalogue.entries.find((e) => e.slug === "edge-database").status, "draft");
  assert.deepEqual(read.coverage, { source: "research-catalog/1", complete: false, listed: 3, expected: 5, missing: 2 },
    "topic folders the index left out are incomplete coverage");
  assert.equal(read.catalogue.revision, "abcdef012345");
  assert.deepEqual(snapshot(root), before);
});

test("AC-3208-2: WHEN catalog/manifest.json is present and nothing is configured THEN it is the source", () => {
  const root = bare();
  writeCatalog(root, RECORDS);
  assert.equal(configuredSource(root).name, "research-catalog/1");
  assert.equal(readCatalogue(root).coverage.complete, true);
  assert.equal(configuredSource(bare()), null);
  assert.equal(readCatalogue(bare()).why, "no index.json catalogue", "no catalogue and no source stays unavailable");
});

test("AC-3208-2: WHEN the configured index doesn't match its manifest, or points outside the library THEN the reader refuses it", () => {
  const tampered = bare();
  writeCatalog(tampered, RECORDS, { tamper: true });
  assert.equal(readCatalogue(tampered).why, "the configured catalogue does not match its manifest");
  assert.equal(catalogSource(bare()).name, "research-catalog/1");
  assert.equal(readCatalogue(bare(), { source: catalogSource(bare()) }).why, "the research-catalog/1 catalogue can't be read");

  const outside = bare();
  writeFileSync(join(outside, "research-library.json"), JSON.stringify({ catalogue: "../elsewhere/manifest.json" }));
  assert.equal(readCatalogue(outside).why, "the configured catalogue is outside the library");
});

test("AC-3208-2: WHEN research/index.json exists THEN it is still the catalogue and the source is not consulted", () => {
  const root = bare();
  writeFileSync(join(root, "research", "index.json"), JSON.stringify({ schema: "research-catalogue/1", revision: "local", entries: [] }));
  writeCatalog(root, RECORDS);
  const read = readCatalogue(root, { source: synthetic(RECORDS, 3) });
  assert.equal(read.catalogue.revision, "local");
  assert.equal(read.coverage, undefined);
});
