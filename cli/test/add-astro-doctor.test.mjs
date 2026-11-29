// #786: `add astro` puts stack-astro in .agents/skills, so the pack must ship the same file under .claude/skills.
// Without the mirror, a fresh Astro app fails doctor's skills check and Claude Code never sees the skill.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { addPack } from "../src/add.mjs";
import { doctor } from "../src/doctor.mjs";
import { init } from "../src/init.mjs";
import { exists, logger, read, tmp } from "./helpers.mjs";

const SKILL = "skills/stack-astro/SKILL.md";
const PACK = fileURLToPath(new URL("../../stacks/astro", import.meta.url));

test("AC-786-1 a fresh app with the Astro pack added still passes doctor's skills check", () => {
  const dir = tmp();
  init(dir, { log: logger() });
  assert.equal(addPack("astro", dir, { log: logger() }), 0);

  assert.ok(exists(dir, `.agents/${SKILL}`));
  assert.equal(read(dir, `.claude/${SKILL}`), read(dir, `.agents/${SKILL}`));

  const log = logger();
  doctor(dir, { log });
  assert.match(log.text(), /✓ \.agents\/skills and \.claude\/skills match/);
  assert.doesNotMatch(log.text(), /✗ \.agents\/skills and \.claude\/skills differ/);
});

test("AC-786-1 the pack's two copies of its skill are byte-identical", () => {
  const copy = (root) => readFileSync(`${PACK}/${root}/${SKILL}`);
  assert.deepEqual(copy(".claude"), copy(".agents"));
});
