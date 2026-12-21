// #3966 slice 1: the issues description is loaded by every session on both hosts. It must stay under 91 UTF-8 bytes
// on each, read the same on both, and keep the requests that pick it: turning a plan, feedback or a bug into issues
// (or tickets), and filing a bug.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { description } from "../../scripts/skill-descriptions.mjs";

const HOSTS = {
  codex: ".agents/skills/issues/SKILL.md",
  claude: ".claude/skills/issues/SKILL.md",
};
const LIMIT = 91;
const TRIGGERS = ["a plan, feedback or a bug into issues", "tickets", "file a bug"];

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const decoded = Object.fromEntries(Object.entries(HOSTS).map(([host, p]) => [host, description(read(p))]));

test("AC-122019402-1: WHEN both hosts list issues THEN the decoded descriptions match, use fewer than 91 UTF-8 bytes each and retain the distinct requests", () => {
  for (const [host, text] of Object.entries(decoded)) {
    assert.equal(typeof text, "string", `${host}: the description decodes`);
    const bytes = Buffer.byteLength(text, "utf8");
    assert.ok(bytes < LIMIT, `${host}: ${bytes} B must be under ${LIMIT} B`);
    for (const t of TRIGGERS) assert.ok(text.includes(t), `${host}: keeps "${t}"`);
  }
  assert.equal(decoded.codex, decoded.claude, "both hosts read the same description");
});
