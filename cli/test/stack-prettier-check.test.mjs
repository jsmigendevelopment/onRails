import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);

test("AC-511-1: WHEN the tech grill's pack-change check is read THEN it says to run npm test with ONRAILS_PRETTIER_INSTALL=1 (or ONRAILS_PRETTIER_DIR), so the AC-421-2 tests do not skip", () => {
  const skill = readFileSync(new URL('.agents/skills/idea/references/stack.md', root), 'utf8');
  const start = skill.indexOf('## Stack packs');
  const packs = skill.slice(start, skill.indexOf('\n## ', start + 1));
  const line = packs.split('\n').find((l) => l.includes('ONRAILS_PRETTIER_INSTALL=1'));
  assert.ok(line, 'the Stack packs section names ONRAILS_PRETTIER_INSTALL=1');
  assert.match(line, /`npm test`/);
  assert.match(line, /`ONRAILS_PRETTIER_DIR`/);
  assert.match(line, /AC-421-2/);
});

test("AC-647-1: WHEN CONTRIBUTING.md tells a contributor what to run after changing a pack THEN it also says to run npm test in cli/ with ONRAILS_PRETTIER_INSTALL=1 or ONRAILS_PRETTIER_DIR", () => {
  const guide = readFileSync(new URL('CONTRIBUTING.md', root), 'utf8');
  const line = guide.split('\n').find((l) => l.includes('If you changed a pack, run'));
  assert.ok(line, 'CONTRIBUTING.md says what to run after changing a pack');
  const after = line.slice(line.indexOf('If you changed a pack, run'));
  const sentence = after.slice(0, after.indexOf('Install a pack'));
  assert.match(sentence, /`npm test` in `cli\/`/);
  assert.match(sentence, /`ONRAILS_PRETTIER_INSTALL=1`/);
  assert.match(sentence, /`ONRAILS_PRETTIER_DIR`/);
  assert.match(sentence, /AC-421-2/);
});
