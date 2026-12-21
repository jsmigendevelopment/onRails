// #3893 slice 1: the dependencies description is shorter, so both hosts load fewer startup bytes. The old and new
// entries are measured with scripts/lean/context-size.mjs on two temp repos that differ only in that one line, and the
// kit's two copies must carry the same new text, so a cut in one copy can't leave the other host loading the old one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { put, tmp } from "./helpers.mjs";
import { TARGETS, measureTarget } from "../../scripts/lean/context-size.mjs";
import { description } from "../../scripts/skill-descriptions.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const COPIES = [".agents/skills/dependencies/SKILL.md", ".claude/skills/dependencies/SKILL.md"];
const OLD =
  'Use when choosing, adding or upgrading a package, or checking its licence ("which package should we use", "is this licence ok").';
const bytes = (text) => Buffer.byteLength(text, "utf8");
const read = (file) => readFileSync(`${ROOT}/${file}`, "utf8");

/** A temp repo holding both copies of `skill` and the kit's instruction and hook files, so only the skill differs. */
function repo(skill) {
  const root = tmp("onrails-dependencies-size-");
  for (const file of ["CLAUDE.md", "AGENTS.md", ".claude/settings.json", ".codex/hooks.json", "docs/state.md"]) {
    put(root, file, read(file));
  }
  for (const copy of COPIES) put(root, copy, skill);
  return root;
}

test("the prior dependencies description was 128 UTF-8 bytes", () => {
  assert.equal(bytes(OLD), 128);
});

test("both skill copies carry the same new description", () => {
  const [source, mirror] = COPIES.map((copy) => description(read(copy)));
  assert.equal(mirror, source);
  assert.notEqual(source, OLD);
  assert.ok(bytes(source) < bytes(OLD), `new description is ${bytes(source)} bytes`);
});

test("the new description keeps one quoted example per use and names each job", () => {
  const desc = description(read(COPIES[0]));
  assert.match(desc, /^Use when /);
  for (const quote of ['"which package should we use"', '"is this licence ok"']) assert.ok(desc.includes(quote), quote);
  for (const job of [/pick|choos/, /adding/, /upgrading/, /licence/]) assert.match(desc, job);
});

test("the startup measurement loads fewer bytes on both hosts with the new description", () => {
  const current = read(COPIES[0]);
  const newDesc = description(current);
  const prior = current.replace(`description: ${newDesc}`, `description: ${OLD}`);
  assert.notEqual(prior, current);
  const before = repo(prior);
  const after = repo(current);
  for (const target of Object.keys(TARGETS)) {
    const delta = measureTarget(before, target).bytes - measureTarget(after, target).bytes;
    assert.equal(delta, bytes(OLD) - bytes(newDesc), target);
    assert.ok(delta > 0, `${target} saves ${delta} bytes`);
  }
});
