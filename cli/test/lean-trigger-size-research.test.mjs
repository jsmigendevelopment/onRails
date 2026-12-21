// #3966 slice 2: the research description is loaded by every session on both hosts. It must stay under 103 UTF-8
// bytes on each, read the same on both, and keep the requests that pick it: a decision that is uncertain and costly
// to undo, and "research this".
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { description } from "../../scripts/skill-descriptions.mjs";

const HOSTS = {
  codex: ".agents/skills/research/SKILL.md",
  claude: ".claude/skills/research/SKILL.md",
};
const LIMIT = 103;
const TRIGGERS = ["decision", "uncertain", "costly to undo", "research this"];

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const decoded = Object.fromEntries(Object.entries(HOSTS).map(([host, p]) => [host, description(read(p))]));

test("AC-122019402-2: WHEN both hosts list research THEN the decoded descriptions match, use fewer than 103 UTF-8 bytes each and retain the distinct requests", () => {
  for (const [host, text] of Object.entries(decoded)) {
    assert.equal(typeof text, "string", `${host}: the description decodes`);
    const bytes = Buffer.byteLength(text, "utf8");
    assert.ok(bytes < LIMIT, `${host}: ${bytes} B must be under ${LIMIT} B`);
    for (const t of TRIGGERS) assert.ok(text.includes(t), `${host}: keeps "${t}"`);
  }
  assert.equal(decoded.codex, decoded.claude, "both hosts read the same description");
});
