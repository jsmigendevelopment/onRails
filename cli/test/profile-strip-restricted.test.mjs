// #2293: a profile copy never carries [research] restricted, in any spelling, so the terms never reach a project.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseToml } from "../../scripts/prose-toml.mjs";
import { RESTRICTED_NOTE, setsRestricted, stripPersonal } from "../../scripts/research-profile.mjs";
import { doctor } from "../src/doctor.mjs";
import { copyProfileIfMissing, profileCopy } from "../src/profile.mjs";
import { logger, put, read, tmp } from "./helpers.mjs";

// Made-up placeholder terms. Each spelling ends with [me], so a test sees that the lines after the list survive.
const TERMS = ["placeholder-alpha", "placeholder-beta"];
const TAIL = '[me]\nname = "x"\n';
const SPELLINGS = [
  '[research]\nrestricted = ["placeholder-alpha", "placeholder-beta"]\noffered = true\n',
  '[research]\nrestricted = [\n  "placeholder-alpha",   # a ] and a [ in a comment\n  "placeholder-beta",\n]\noffered = true\n',
  '[research]\nrestricted = [ "placeholder-alpha", "with ] inside",\n  \'placeholder-beta\' ]\n',
  '["research"]\n"restricted" = [\n  \'placeholder-alpha\',\n  "placeholder-beta"\n  ]\n',
  "[ 'research' ] # mine\r\nrestricted = [\r\n  \"placeholder-alpha\",\r\n  \"placeholder-beta\",\r\n]\r\noffered = true\r\n",
  'research.restricted = ["placeholder-alpha", "placeholder-beta"]\n[research]\noffered = true\n',
  'research.restricted = [\n  "placeholder-alpha",\n  "placeholder-beta",\n]\n',
  '"research" . "restricted" = [\n"placeholder-alpha", "placeholder-beta"]\n',
  'research = { restricted = ["placeholder-alpha", "placeholder-beta"], offered = true }\n',
  'research = { restricted = [\n  "placeholder-alpha",\n  "placeholder-beta",\n] }\n',
  '[research]\nrestricted = [\n  """placeholder-alpha\n]\n[me]\nplaceholder-beta""",\n]\n',
  '[research]\nrestricted = [\n["placeholder-alpha"],\n]\nrestricted.more = ["placeholder-beta"]\n',
  '[research.restricted]\nlist = ["placeholder-alpha"]\n[research.restricted.more]\nlist = [\n"placeholder-beta"]\n',
].map((toml) => toml + TAIL);

const hasNoTerm = (text, label) => { for (const term of TERMS) assert.ok(!text.includes(term), `${label} still holds a term`); };

test("AC-2293-1: WHEN [research] restricted is on one line or many, dotted or inline THEN stripPersonal drops every term and leaves a note", () => {
  for (const toml of SPELLINGS) {
    const stripped = stripPersonal(toml);
    hasNoTerm(stripped, JSON.stringify(toml));
    assert.ok(stripped.includes(`# ${RESTRICTED_NOTE}`), toml);
    assert.equal(setsRestricted(stripped), false, toml);
    const parsed = parseToml(stripped);
    assert.equal(parsed.me?.name, "x", toml);
    assert.equal(parsed.research?.restricted, undefined, toml);
  }
});

test("AC-2293-1: WHEN restricted sits outside [research] or research has no list THEN the copy keeps it", () => {
  const keep = '[other]\nrestricted = ["kept"]\n[research]\noffered = true\nlibrary_note = "restricted"\n';
  assert.equal(stripPersonal(keep), keep);
  assert.equal(setsRestricted(keep), false);
  const inline = 'research = { offered = true }\n';
  assert.equal(stripPersonal(inline), inline);
});

test("AC-2293-1: WHEN init's copy or profile copy writes a project profile THEN it holds none of the terms", async () => {
  for (const toml of SPELLINGS) {
    const home = tmp("onrails-home-");
    put(home, ".onrails/profile.toml", toml);
    const fresh = tmp("onrails-proj-");
    assert.equal(copyProfileIfMissing(fresh, { home }), true);
    const copied = tmp("onrails-proj-");
    assert.equal(await profileCopy(copied, { home, yes: true, log: logger() }), 0);
    for (const dir of [fresh, copied]) {
      const text = read(dir, "docs/profile.toml");
      hasNoTerm(text, JSON.stringify(toml));
      assert.ok(text.includes(`# ${RESTRICTED_NOTE}`));
    }
  }
});

test("AC-2293-2: WHEN a project's docs/profile.toml sets [research] restricted THEN doctor flags it without quoting a term", () => {
  for (const toml of SPELLINGS) {
    const dir = tmp("onrails-proj-");
    put(dir, "docs/profile.toml", toml);
    const log = logger();
    doctor(dir, { log });
    assert.match(log.text(), /✗ docs\/profile\.toml sets \[research\] restricted/, toml);
    hasNoTerm(log.text(), "doctor's output");
  }
  const clean = tmp("onrails-proj-");
  put(clean, "docs/profile.toml", stripPersonal(SPELLINGS[1]));
  const quiet = logger();
  doctor(clean, { log: quiet });
  assert.doesNotMatch(quiet.text(), /sets \[research\] restricted/);
});
