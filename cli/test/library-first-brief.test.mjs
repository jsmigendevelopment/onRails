// #3210 slice 1: rule 2 in AGENTS.md (every session loads it) tells a brief's author to look in the configured library
// first, to fall back to the offline lookup when there is no connector, to cite the folder only in the private brief,
// and to report a lookup that could not run as unavailable coverage, never as a miss.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const rule2 = (text) => text.split("\n").find((line) => line.startsWith("2. ")) ?? "";

// Which lookup the rule sends a brief's author to first, for a synthetic project with or without a library connector.
const firstLookup = (rule, { configured }) => {
  const m = rule.match(/use `library_search`\/`library_read` if configured, else `([^`]+)`/);
  assert.ok(m, "rule 2 names the connector tools, the condition and the offline fallback");
  return configured ? ["library_search", "library_read"] : [m[1]];
};

test("AC-3210-1: WHEN a brief needs a decision THEN rule 2 sends the author to the configured library first, cites the folder privately and reports unavailable coverage accurately", () => {
  const rule = rule2(read("AGENTS.md"));
  assert.match(rule, /^2\. \*\*Library first:\*\* before guessing or going online, /, "the lookup comes before a guess or a web search");

  // Configured example: a project with a library connector searches and reads it before anything else.
  assert.deepEqual(firstLookup(rule, { configured: true }), ["library_search", "library_read"]);
  // Offline example: no connector is not a blocker; the existing offline lookup still runs.
  assert.deepEqual(firstLookup(rule, { configured: false }), ["research-lookup.mjs"]);
  assert.doesNotMatch(rule, /\b(must|always) (use|configure|connect)\b/i, "the connector is never mandatory");

  // The citation names the folder and stays in the private brief.
  assert.match(rule, /Cite the folder in the private brief\./);

  // A lookup that could not run is unavailable coverage, not a miss; only a real miss goes on to ask's route.
  const unavailable = rule.indexOf("Unavailable isn't a miss.");
  const miss = rule.indexOf("No hit? Decide as `ask`, \"Asking the person\", says.");
  assert.ok(unavailable !== -1, "an unavailable lookup is told apart from a miss");
  assert.ok(miss > unavailable, "the miss route follows the unavailable case");

  // The shipped kit carries the same rule.
  assert.equal(rule2(read("plugin/cli/kit/files/core/AGENTS.md")), rule);
});
