// #1111: a profile copy never carries [writing] default_voice, so a home voice never lands in a client project.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { readVoiceSetting, resolveVoice } from "../../.agents/skills/writing-for-people/scripts/resolve-voice.mjs";
import { stripPersonal } from "../src/research-library.mjs";
import { copyProfileIfMissing, profileCopy } from "../src/profile.mjs";
import { logger, put, read, tmp } from "./helpers.mjs";

const NOTE = "# default_voice: not copied from your personal profile; set it per project";
const PROFILE = '[me]\nname = "x"\n\n[writing]\ndefault_voice = "a"   # mine\nlanguage = "en"\n\n[other]\ndefault_voice = "kept"\n';

test("AC-1111-8: WHEN stripPersonal runs on [writing] default_voice and language THEN default_voice is commented out and language kept", () => {
  assert.equal(stripPersonal(PROFILE), `[me]\nname = "x"\n\n[writing]\n${NOTE}\nlanguage = "en"\n\n[other]\ndefault_voice = "kept"\n`);
});

test("AC-1111-8: WHEN init's copy or profile copy writes a project profile THEN it has no active default_voice and resolves to neutral", async () => {
  const home = tmp("onrails-home-");
  put(home, ".onrails/profile.toml", PROFILE);
  put(home, ".onrails/voices/a.toml", "[voice]\n");
  const fresh = tmp("onrails-proj-");
  assert.equal(copyProfileIfMissing(fresh, { home }), true);
  const copied = tmp("onrails-proj-");
  assert.equal(await profileCopy(copied, { home, yes: true, log: logger() }), 0);
  for (const dir of [fresh, copied]) {
    const text = read(dir, "docs/profile.toml");
    assert.equal(readVoiceSetting(text).state, "unset");
    assert.match(text, /^language = "en"$/m);
    assert.equal(resolveVoice({ projectDir: dir, home }).voice, "neutral");
  }
});

test("AC-1111-8: WHEN default_voice is spelled with a quoted table or key, a dotted key or an inline table THEN the copy has none of it", () => {
  const spellings = [
    '["writing"]\n"default_voice" = "a"\n',
    "[ 'writing' ]\r\n'default_voice' = 'a'\r\n",
    '[writing]\n  default_voice   =   """a"""\n',
    'writing.default_voice = "a"\n[writing]\nlanguage = "en"\n',
    'writing = { default_voice = "a" }\n',
    '"writing".default_voice = "a"\n',
    '[writing]\ndefault_voice = "a"\n[other]\n[writing]\ndefault_voice = "a"\n',
  ];
  for (const toml of spellings) {
    const stripped = stripPersonal(toml);
    assert.doesNotMatch(stripped, /^\s*["']?(?:writing["']?\s*\.\s*["']?)?default_voice|^\s*["']?writing["']?\s*=/m, toml);
    assert.equal(readVoiceSetting(stripped).state, "unset", toml);
    const dir = tmp("onrails-proj-");
    mkdirSync(join(dir, "docs"));
    put(dir, "docs/profile.toml", stripped);
    assert.equal(resolveVoice({ projectDir: dir, home: tmp("onrails-home-") }).voice, "neutral");
  }
});
