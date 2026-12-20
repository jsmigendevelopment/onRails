import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

// #3090 slice 3: a dictated word matches a glossary line. The agent reads ask's "Who you're working with", which runs
// voice.mjs and, for voice or both, loads references/voice.md. That file must still separate a routine term (take the
// reading, ask nothing) from a risky name (confirm in one line, even with a glossary hit), and keep quoted handoffs.
// A shorter reference drops only the load condition the entry already gives, and loses no branch.
const SOURCE = ".agents/skills/ask/references/voice.md";
const COPY = ".claude/skills/ask/references/voice.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const exists = (p) => existsSync(new URL(`../../${p}`, import.meta.url));
// The whole reference on 42d8d9313 and on aimain eff90b07, the base of this slice.
const BEFORE_BYTES = 2567;

const text = read(SOURCE);
const entry = read(".agents/skills/ask/SKILL.md");
const section = (md, heading) => {
  const parts = md.split(`\n## ${heading}\n`);
  assert.equal(parts.length, 2, `the file has one "## ${heading}" section`);
  return parts[1].split("\n## ")[0];
};

test("AC-1913203-1: WHEN a glossary match occurs during routine discussion THEN the route reaches voice.md and it still reads by sound", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  // The route: the entry runs the check once and selects this file for voice or both only.
  const who = section(entry, "Who you're working with");
  assert.match(who, /Run `node \.agents\/skills\/ask\/scripts\/voice\.mjs` once per session\. It prints their recorded `input` \(typing, voice, both or unset\)[^\n]*For voice or both, read `references\/voice\.md`\. For typing or unset, skip it\./);
  assert.match(entry, /^\| `references\/voice\.md` \| `voice\.mjs` says `input` is `voice` or `both`: /m);
  // Sound-based reading: every kind of mishearing, the lookup order, and the silent correction.
  const sound = section(text, "Read by sound");
  assert.match(sound, /^- Hear the words, not the spelling\. Take the meaning the sounds fit in this repo\.$/m);
  for (const kind of ['homophones ("to", "two", "too")', 'split or merged words ("sub thread", "subthread")', 'numbers heard as words and words heard as numbers ("10 stack" for "TanStack")', 'names heard as common words ("on Rails" for onRails, "signing" for "assigning")']) {
    assert.ok(sound.includes(kind), `Read by sound keeps ${kind}`);
  }
  assert.match(sound, /^- Check the glossary first, then the repo's own names \(`package\.json`, `docs\/stack\.md`, file names\)\.$/m);
  assert.match(sound, /\*\*Never correct or comment on the wording\.\*\* No "did you mean", no repeating the fix back, no asking them to retype\. "Use 10 stack start" means TanStack Start: write TanStack Start and ask nothing\./);
  // A routine match is a hint, and a cheap-to-undo reading goes on without a question.
  assert.match(section(text, "The glossary"), /read each line as a hint, not a find and replace/);
  assert.match(section(text, "Confirm only in a risky spot"), /^- Cheap to undo \(a stack pick, a doc, a draft, a name in a plan\)\? Take the likely reading and go on\.$/m);
  assert.ok(Buffer.byteLength(text, "utf8") < BEFORE_BYTES, `voice.md is under ${BEFORE_BYTES} B`);
  // The load condition lives only in the entry now.
  assert.ok(!text.includes("Load this when"), "the reference does not restate the entry's load condition");
});

test("AC-1913203-1: WHEN the dictated word is a risky name THEN the precise confirmation conditions survive, glossary hit or not", () => {
  const risky = section(text, "Confirm only in a risky spot");
  assert.match(risky, /^A risky spot is money, deleting, deploying or publishing, or a name or number that picks which account, environment or thing gets changed, where a mishearing would change what happens\.$/m);
  assert.match(risky, /^- Risky, and your reading is a guess\? Confirm before the step, in one line, with your reading: `I read "10 stack start" as TanStack Start, right\?` Ask nothing else\./m);
  assert.match(risky, /A glossary line makes a reading likelier, not certain: still confirm\./);
  assert.match(risky, /^ {2}- \*\*Below Full:\*\* wait, then do what they confirm\.$/m);
  assert.match(risky, /^ {2}- \*\*On Full:\*\* don't wait\. Take the likely reading, say it in one line, record it as an AI pick, not reviewed, and go on\.$/m);
  // Only a person's confirmation grows the glossary; a Full pick does not.
  const glossary = section(text, "The glossary");
  assert.match(glossary, /Add a line only after the person confirms a reading: their yes to your one-line confirm, or their own correction\. A pick on Full is not a confirmation\./);
  assert.match(glossary, /`node \.agents\/skills\/ask\/scripts\/voice\.mjs add "<heard>" "<meant>"`\. Same words again update the line\./);
  assert.match(glossary, /It is personal: never in a repo\. The kit's own names \(onRails, TanStack, Clerk, Drizzle, shadcn, Wrangler\) are built in\./);
  assert.match(text, /\*\*Done when\*\* you ran the script this session, and every mishearing the person confirmed is a line in the glossary\./);
});

test("AC-1913203-1: WHEN a handoff carries dictated words THEN they stay quoted, and every destination still resolves", () => {
  const handoff = section(text, "Handoffs stay word for word");
  assert.match(handoff, /Quote the person's exact words, as `ask` says, with your reading beside them when it differs: `Owner: "…10 stack start…" \(read as: TanStack Start\)`\./);
  assert.match(read(".agents/skills/ask/references/handoffs.md"), /Dictated words stay as typed[^\n]*\(read as: TanStack Start\)[^\n]*\(`voice\.md`\)/, "handoffs.md still points back here");
  for (const p of [".agents/skills/ask/scripts/voice.mjs", "docs/stack.md", "package.json"]) {
    const named = p.endsWith("voice.mjs") ? "voice.mjs" : p;
    assert.ok(text.includes(named), `voice.md still names ${named}`);
    if (p.endsWith("voice.mjs")) assert.ok(exists(p), `${p} exists`);
  }
  assert.ok(text.includes("~/.onrails/glossary.toml"), "voice.md still names the glossary file");
});
