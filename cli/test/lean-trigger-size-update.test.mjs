// #3960 slice 4: the update skill's description stays the same on both hosts (and the plugin copy), under 121 UTF-8
// bytes, and still names the requests that select it: /update, and asking whether onRails, its plugin or kit is up to
// date. The command itself lives in the skill body.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { description } from "../../scripts/skill-descriptions.mjs";

const ROOT = new URL("../../", import.meta.url);
const COPIES = [".agents/skills/update/SKILL.md", ".claude/skills/update/SKILL.md", "plugin/skills/update/SKILL.md"];
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, ROOT)), "utf8");
const descriptions = () => COPIES.map((rel) => ({ rel, value: description(read(rel)) }));

test("AC-122019401-4: both hosts list the same update description, under 121 UTF-8 bytes", () => {
  const all = descriptions();
  for (const { rel, value } of all) {
    assert.notEqual(value, null, `${rel}: no one-line description`);
    assert.ok(Buffer.byteLength(value, "utf8") < 121, `${rel}: ${Buffer.byteLength(value, "utf8")} bytes, not under 121`);
  }
  for (const { rel, value } of all.slice(1)) assert.equal(value, all[0].value, `${rel} differs from ${all[0].rel}`);
});

test("AC-122019401-4: the description keeps /update and the up-to-date question for onRails, its plugin and kit", () => {
  for (const { rel, value } of descriptions()) {
    assert.match(value, /"\/update"/, `${rel}: lost /update`);
    assert.match(value, /up to date/, `${rel}: lost the up-to-date question`);
    for (const word of ["onRails", "plugin", "kit"]) assert.ok(value.includes(word), `${rel}: lost "${word}"`);
  }
});

test("AC-122019401-4: the update command stays in the skill body", () => {
  for (const rel of COPIES) assert.match(read(rel), /npx --yes onrails@latest update "<project root>" --all/, `${rel}: command gone`);
});
