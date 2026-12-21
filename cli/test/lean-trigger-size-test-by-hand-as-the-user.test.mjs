// #3968 slice 3: the test-by-hand-as-the-user description is loaded by every session on both hosts. It must stay
// under 104 UTF-8 bytes on each, read the same on both, and keep the requests that pick it: testing a change by hand
// like a person, clicking through it as a user, and "is the number right".
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { description } from "../../scripts/skill-descriptions.mjs";

const HOSTS = {
  codex: ".agents/skills/test-by-hand-as-the-user/SKILL.md",
  claude: ".claude/skills/test-by-hand-as-the-user/SKILL.md",
};
const LIMIT = 104;
const TRIGGERS = ["testing a change by hand like a person", "click through it", "is the number right"];

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const decoded = Object.fromEntries(Object.entries(HOSTS).map(([host, p]) => [host, description(read(p))]));

test("AC-122019404-3: WHEN both hosts list test-by-hand-as-the-user THEN the decoded descriptions match, use fewer than 104 UTF-8 bytes each and retain the distinct requests", () => {
  for (const [host, text] of Object.entries(decoded)) {
    assert.equal(typeof text, "string", `${host}: the description decodes`);
    const bytes = Buffer.byteLength(text, "utf8");
    assert.ok(bytes < LIMIT, `${host}: ${bytes} B must be under ${LIMIT} B`);
    for (const t of TRIGGERS) assert.ok(text.includes(t), `${host}: keeps "${t}"`);
  }
  assert.equal(decoded.codex, decoded.claude, "both hosts read the same description");
});
