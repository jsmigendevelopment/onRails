// #3968 slice 1: the build description both hosts list is shorter than 84 UTF-8 bytes, the same on both, and still
// names implementing one numbered issue, "implement issue 12" and "build this issue".
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { description, measure } from "../../scripts/skill-descriptions.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const HOSTS = [".agents/skills", ".claude/skills"];
// Bytes on 4751534ee were 84; the slice's budget is fewer than that.
const LIMIT = 84;
const TRIGGERS = [/implementing one numbered issue/, /"implement issue 12"/, /"build this issue"/];

const read = (dir) => description(readFileSync(`${root}${dir}/build/SKILL.md`, "utf8"));

test("AC-122019404-1: WHEN both hosts list build THEN the decoded descriptions match, use fewer than 84 UTF-8 bytes each and retain the distinct requests", () => {
  const [first, ...rest] = HOSTS.map(read);
  assert.ok(first, `${HOSTS[0]}/build has a one-line description`);
  for (const [i, text] of rest.entries()) assert.equal(text, first, `${HOSTS[i + 1]}/build matches ${HOSTS[0]}`);
  for (const dir of HOSTS) {
    const text = read(dir);
    const bytes = Buffer.byteLength(text, "utf8");
    assert.ok(bytes < LIMIT, `${dir}/build: ${bytes} B, want fewer than ${LIMIT}`);
    const listed = measure(`${root}${dir}`).find(({ file }) => file.split("/").at(-2) === "build");
    assert.equal(listed?.bytes, bytes, `${dir} lists build at the decoded byte count`);
    for (const trigger of TRIGGERS) assert.match(text, trigger, `${dir}/build still names ${trigger}`);
  }
});
