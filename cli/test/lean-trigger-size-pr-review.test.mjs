// #3968 slice 2: pr-review's startup description stays under its M1 budget on both hosts, keeps the words that
// recognize an independent review of a pull request or branch and "review this PR", and both copies match.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { description, measure } from "../../scripts/skill-descriptions.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const HOSTS = [".agents/skills", ".claude/skills"];
const SKILL = "pr-review";
// Each description must use fewer UTF-8 bytes than this (109 B on aimain d8e44c5f).
const LIMIT = 109;
// The distinct requests the description must still recognize.
const TRIGGERS = [/review a pull request or branch/, /independent reviewer/, /"review this PR"/];

test("AC-122019404-2: WHEN both hosts list pr-review THEN the decoded descriptions match, use fewer than 109 UTF-8 bytes each and retain the distinct requests above", () => {
  const texts = HOSTS.map((dir) => {
    const listed = measure(`${root}${dir}`).find(({ file }) => file.split("/").at(-2) === SKILL);
    assert.ok(listed, `${dir} lists ${SKILL}`);
    assert.equal(typeof listed.bytes, "number", `${dir}/${SKILL} has a one-line description`);
    assert.ok(listed.bytes < LIMIT, `${dir}/${SKILL}: ${listed.bytes} B, must be under ${LIMIT}`);
    const text = description(readFileSync(listed.file, "utf8"));
    assert.equal(Buffer.byteLength(text, "utf8"), listed.bytes, `${dir}/${SKILL} measures the decoded text`);
    for (const trigger of TRIGGERS) assert.match(text, trigger, `${dir}/${SKILL} keeps ${trigger}`);
    return text;
  });
  assert.equal(texts[1], texts[0], "both hosts carry the same description");
});
