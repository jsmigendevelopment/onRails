// #3960 slice 1: the stack-tanstack-start description is loaded by every session on both hosts. It must stay under
// 131 UTF-8 bytes on each, read the same on both, and keep the requests that pick it: setting up (slice 0) or
// building a TanStack Start app on Workers with D1, Drizzle, Clerk and deploys.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { description } from "../../scripts/skill-descriptions.mjs";

const HOSTS = {
  codex: ".agents/skills/stack-tanstack-start/SKILL.md",
  claude: ".claude/skills/stack-tanstack-start/SKILL.md",
};
const LIMIT = 131;
const TRIGGERS = ["setting up", "slice 0", "building", "TanStack Start", "Workers", "D1", "Drizzle", "Clerk", "deploys"];

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const decoded = Object.fromEntries(Object.entries(HOSTS).map(([host, p]) => [host, description(read(p))]));

test("AC-122019401-1: WHEN both hosts list stack-tanstack-start THEN the decoded descriptions match, use fewer than 131 UTF-8 bytes each and retain the distinct requests", () => {
  for (const [host, text] of Object.entries(decoded)) {
    assert.equal(typeof text, "string", `${host}: the description decodes`);
    const bytes = Buffer.byteLength(text, "utf8");
    assert.ok(bytes < LIMIT, `${host}: ${bytes} B must be under ${LIMIT} B`);
    for (const t of TRIGGERS) assert.ok(text.includes(t), `${host}: keeps "${t}"`);
  }
  assert.equal(decoded.codex, decoded.claude, "both hosts read the same description");
});
