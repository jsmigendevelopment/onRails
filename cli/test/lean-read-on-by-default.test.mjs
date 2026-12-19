// Tests for #3039 slice 1: stack-tanstack-start/references/on-by-default.md opens with a short lookup from each shipped
// feature to its files and its proof, so checking what the pack already supplies stops before the feature descriptions.
// The full feature map and the e2e proof list stay below it, every rule and destination kept. Reads both source mirrors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MIRRORS = [".agents/skills/stack-tanstack-start", ".claude/skills/stack-tanstack-start"];
const REFERENCE = "references/on-by-default.md";
const read = (path) => readFileSync(join(ROOT, path), "utf8").replaceAll("\r\n", "\n");
// The whole file an agent read for this task before the lookup, in UTF-8 bytes, at f5881ead8b01 and on aimain.
const BYTES_BEFORE = 11617;
const AREAS = ["Headers", "CSP", "Limits", "Errors", "Env", "Sign-in", "Spam", "Launch", "Test site", "Bots", "SEO", "Speed", "Access", "Theme", "Quality"];
// Instructions only the descriptions and the proof list hold: the cut must keep each one.
const KEPT = [
  "Never empty (that turns Clerk's check off)",
  "Bump `@clerk/backend` (dev) with `@clerk/tanstack-react-start`: it must be the version that one resolves",
  "only `parseBearer` in `src/lib/http.ts` reads `Authorization`",
  "Production starts **not launched**",
  "so every path guard compares the path Start routes",
  "nothing merges on its own",
  "The six previews run on ports 4173 to 4178 (the first Clerk one migrates the local D1); `CLOUDFLARE_INCLUDE_PROCESS_ENV=true` makes `vite preview` take vars from the shell.",
];

/** The text under a `## ` heading, up to the next `## ` heading. */
function section(text, heading) {
  const start = text.indexOf(`\n## ${heading}\n`);
  assert.ok(start >= 0, `missing ## ${heading}`);
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start + 1, end < 0 ? undefined : end + 1);
}

/** A Markdown table under a header line: first cell → the remaining cells. */
function table(text, header) {
  const lines = text.split("\n");
  const at = lines.indexOf(header);
  assert.ok(at >= 0, `missing table ${header}`);
  const rows = new Map();
  for (const line of lines.slice(at + 2)) {
    if (!line.startsWith("| ")) break;
    const cells = line.slice(2, -2).split(" | ");
    rows.set(cells[0], cells.slice(1));
  }
  return rows;
}

const specs = (text) => new Set(text.match(/`(?:e2e|src)\/[^`]+\.(?:spec|test)\.ts`/g) ?? []);

test("AC-onbydefault-1: WHEN checking what the pack already supplies THEN the reader finds the area, implementation location and verification path without reading unrelated feature descriptions", () => {
  const texts = MIRRORS.map((m) => read(`${m}/${REFERENCE}`));
  assert.equal(texts[0], texts[1], "both mirrors hold the same reference");
  const ref = texts[0];

  // The lookup comes first and tells the reader to stop there; the descriptions come after it.
  const lookup = section(ref, "Lookup");
  assert.ok(ref.indexOf("\n## Lookup\n") < ref.indexOf("\n## Details\n"), "the lookup comes before the descriptions");
  assert.match(lookup, /find its area here and stop\./);
  assert.match(lookup, /\[Details\]\(#details\) only for what a feature does/);
  assert.match(lookup, /\[Proof list\]\(#proof-list\) only for what one spec covers/);
  assert.doesNotMatch(lookup, /\| What \|/, "the lookup carries no feature descriptions");

  const short = table(lookup, "| Area | Where | Proof |");
  const full = table(section(ref, "Details"), "| Area | What | Where |");
  assert.deepEqual([...short.keys()], AREAS, "the lookup lists every area in order");
  assert.deepEqual([...full.keys()], AREAS, "the details still list every area in order");
  for (const area of AREAS) {
    const [where, proof] = short.get(area);
    const [what, fullWhere] = full.get(area);
    // Every implementation location survives exactly: the lookup's Where is the details' Where.
    assert.equal(where, fullWhere, `${area}: the lookup names the same files as the details`);
    assert.ok(proof.trim(), `${area}: the lookup names its proof`);
    assert.ok(what.length > where.length / 4, `${area}: the details keep the description`);
  }

  // Every proof the lookup names is a spec the proof list or the details name, and every listed spec has an area.
  const proofList = section(ref, "Proof list");
  assert.match(proofList, /^What the e2e suite proves: `e2e\/api\.spec\.ts`/m);
  const named = new Set([...short.values()].flatMap(([, proof]) => [...specs(proof)]));
  const listed = specs(proofList);
  for (const spec of named) assert.ok(listed.has(spec) || section(ref, "Details").includes(spec), `${spec} is a real proof in the reference`);
  for (const spec of listed) assert.ok(named.has(spec), `${spec} from the proof list has an area in the lookup`);

  // Nothing the descriptions or the proof list said is lost.
  for (const phrase of KEPT) assert.ok(ref.includes(phrase), `the reference keeps "${phrase}"`);

  // The read stops at the details: far fewer bytes than the whole file before.
  const readBytes = Buffer.byteLength(ref.slice(0, ref.indexOf("\n## Details\n")), "utf8");
  assert.ok(readBytes * 3 < BYTES_BEFORE, `lookup read ${readBytes} B is under a third of ${BYTES_BEFORE} B`);
});

test("AC-onbydefault-1: the existing callers still reach the reference", () => {
  for (const mirror of MIRRORS) {
    const entry = read(`${mirror}/SKILL.md`);
    assert.ok(entry.includes("](references/on-by-default.md)"), `${mirror}/SKILL.md still links the reference`);
    assert.match(entry, /^\| `references\/on-by-default\.md` \| Inspecting a bundled feature/m, `${mirror}/SKILL.md still indexes it`);
  }
});
