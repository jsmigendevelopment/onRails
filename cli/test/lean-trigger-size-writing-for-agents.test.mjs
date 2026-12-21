// #3966 slice 3: every session lists the writing-for-agents description at startup, on both hosts. It is shorter and
// still names each distinct request: writing or editing what an agent reads, AGENTS.md, writing a skill, a skill that
// doesn't fire, and the way out for text a person reads. Both hosts' real copies are read as YAML reads them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { description } from "../../scripts/skill-descriptions.mjs";

const HOSTS = [".agents/skills", ".claude/skills"];
/** The description's UTF-8 bytes on the starting revision (aimain d8e44c5f): 161. Each copy must use fewer. */
const LIMIT_BYTES = 161;
const REQUESTS = [
  [/writing or editing what an agent reads/, "writing or editing what an agent reads"],
  [/"update AGENTS\.md"/, "AGENTS.md"],
  [/"write a skill"/, "writing a skill"],
  [/"[^"]*skill doesn't fire"/, "a skill that doesn't fire"],
  [/[Tt]ext a person reads goes to writing-for-people/, "the redirect for human readers"],
];

const read = (host) => {
  const file = `${host}/writing-for-agents/SKILL.md`;
  const value = description(readFileSync(new URL(`../../${file}`, import.meta.url), "utf8"));
  assert.ok(value, `${file} has a one-line description`);
  return value;
};

test("AC-122019402-3: WHEN both hosts list writing-for-agents THEN the decoded descriptions match, use fewer than 161 UTF-8 bytes each and retain the distinct requests", () => {
  const [source, copy] = HOSTS.map(read);
  assert.equal(copy, source, "both hosts list the same description");
  for (const [host, value] of HOSTS.map((h, i) => [h, [source, copy][i]])) {
    const bytes = Buffer.byteLength(value, "utf8");
    assert.ok(bytes < LIMIT_BYTES, `${host}: writing-for-agents lists ${bytes} B, under ${LIMIT_BYTES} B`);
    for (const [term, request] of REQUESTS) assert.match(value, term, `${host} still names ${request}`);
  }
});
