// #3967 slice 3: the automation description both hosts list is shorter than 114 UTF-8 bytes, the same on both hosts,
// and still names changing how much agents do alone plus each of its quoted requests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { description, measure } from "../../scripts/skill-descriptions.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const HOSTS = [".agents/skills", ".claude/skills"];
const NAME = "automation";
const LIMIT = 114;
// The job and each distinct request a person types for it, so dropping one to meet the budget fails.
const TRIGGERS = [/how much agents do alone/, /"go full auto"/, /"hands-on mode"/, /"stop merging without me"/];

const read = (dir) => description(readFileSync(`${root}${dir}/${NAME}/SKILL.md`, "utf8"));

test("AC-122019403-3: WHEN both hosts list automation THEN the decoded descriptions match, use fewer than 114 UTF-8 bytes each and retain the distinct requests", () => {
  const texts = HOSTS.map((dir) => {
    const text = read(dir);
    assert.equal(typeof text, "string", `${dir}/${NAME} has a one-line description`);
    const listed = measure(`${root}${dir}`).find(({ file }) => file.split("/").at(-2) === NAME);
    assert.ok(listed, `${dir} lists ${NAME}`);
    assert.equal(listed.bytes, Buffer.byteLength(text, "utf8"), `${dir} lists the decoded description's bytes`);
    assert.ok(listed.bytes < LIMIT, `${dir}/${NAME}: ${listed.bytes} B, must be under ${LIMIT}`);
    for (const trigger of TRIGGERS) assert.match(text, trigger, `${dir}/${NAME} keeps ${trigger}`);
    return text;
  });
  assert.equal(texts[1], texts[0], "both hosts list the same automation description");
});
