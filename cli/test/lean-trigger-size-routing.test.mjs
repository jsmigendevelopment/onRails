// #3967 slice 2: routing's startup description is shorter on both hosts and still names each request it answers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { measure, description } from "../../scripts/skill-descriptions.mjs";
import { readFileSync } from "node:fs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const HOSTS = [".agents/skills", ".claude/skills"];
// Fewer than this many UTF-8 bytes on each host (112 B at the start of #3967).
const LIMIT = 112;
// The distinct requests the description must keep, so a dropped trigger fails.
const REQUESTS = [/choosing a model, effort or account/, /placing PMs/, /"which model should do this"/, /"route this issue"/];

const listed = (dir) => measure(`${root}${dir}`).find(({ file }) => file.split("/").at(-2) === "routing");

test("AC-122019403-2: WHEN both hosts list routing THEN the decoded descriptions match, use fewer than 112 UTF-8 bytes each and retain the distinct requests", () => {
  const texts = HOSTS.map((dir) => {
    const entry = listed(dir);
    assert.ok(entry, `${dir} lists routing`);
    assert.equal(typeof entry.bytes, "number", `${dir}/routing has a one-line description`);
    assert.ok(entry.bytes < LIMIT, `${dir}/routing description is ${entry.bytes} B, needs fewer than ${LIMIT}`);
    const text = description(readFileSync(entry.file, "utf8"));
    assert.equal(Buffer.byteLength(text, "utf8"), entry.bytes, `${dir}: measured bytes are the decoded text's bytes`);
    for (const request of REQUESTS) assert.match(text, request, `${dir}/routing still names ${request}`);
    assert.match(text, /^Use when /, `${dir}/routing starts with "Use when"`);
    return text;
  });
  assert.equal(texts[1], texts[0], "both hosts carry the same routing description");
});
