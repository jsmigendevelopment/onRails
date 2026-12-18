// Tests for scripts/check-research.mjs on a single run folder: REPORT.md, provenance.json, sources.csv and claims.csv,
// with no index (a captured research run, #2394).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { fileURLToPath } from "node:url";
import { checkResearch } from "../../scripts/check-research.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/check-research.mjs", import.meta.url));
const TODAY = "2026-12-01";
const AUTHOR = { role: "author", model: "unknown", effort: "unknown", harness: "research-dispatch.mjs", started: "2026-11-01", finished: "2026-11-02", brief: "BRIEF.md" };

// A run folder that passes. Overrides change one part.
function run({ record = {}, claims = "id,claim,label,sources,date\nc1,It is MIT,read-in-source,s1,2026-11-01\n", report = true } = {}) {
  const dir = tmp("onrails-research-run-");
  put(dir, "BRIEF.md", "# Brief\n");
  if (report) put(dir, "REPORT.md", "# Report\n");
  put(dir, "provenance.json", JSON.stringify({ schema: "research-provenance/1", dossier: "REPORT.md", stores: ["desk"], roles: [AUTHOR], ...record }));
  put(dir, "sources.csv", "id,title,location,accessed,read\ns1,The licence,repo/LICENSE,2026-11-01,full\n");
  put(dir, "claims.csv", claims);
  return dir;
}

const errors = (dir) => checkResearch(dir, { today: TODAY }).errors.join("\n");

test("a valid run folder passes without an index, as one dossier", () => {
  const r = checkResearch(run(), { today: TODAY });
  assert.deepEqual(r.errors, []);
  assert.equal(r.dossiers, 1);
});

test("a broken run folder names the failing file", () => {
  assert.match(errors(run({ claims: "id,claim,label,sources,date\nc1,It is fast,obvious,s9,2026-11-01\n" })), /^claims\.csv:2: label must be one of/m);
  assert.match(errors(run({ claims: "id,claim,label,sources,date\nc1,It is fast,anecdote,s9,2026-11-01\n" })), /^claims\.csv:2: source s9 is not in sources\.csv/m);
  assert.match(errors(run({ report: false })), /^REPORT\.md: not found/m);
  assert.match(errors(run({ record: { dossier: "../REPORT.md" } })), /^provenance\.json: dossier must name the report in this folder/m);
  assert.match(errors(run({ record: { roles: [] } })), /^provenance\.json: roles must list at least the author/m);
  const noClaims = run();
  put(noClaims, "provenance.json", "{");
  assert.match(errors(noClaims), /^provenance\.json: not valid JSON/m);
});

test("the command line exits 0 on a valid run folder and names the failing file on a broken one", () => {
  const cli = (dir) => spawnSync(process.execPath, [SCRIPT, dir, "--today", TODAY], { encoding: "utf8", env: safeEnv() });
  const good = cli(run());
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /research: 1 dossiers, 0 errors/);
  const bad = cli(run({ claims: "id,claim,label,sources,date\nc1,It is fast,obvious,s1,2026-11-01\n" }));
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /error: claims\.csv:2: label must be one of/);
});

test("a folder with neither an index nor provenance.json still fails on the missing index", () => {
  assert.match(errors(tmp("onrails-research-run-")), /README\.md: missing/);
});
