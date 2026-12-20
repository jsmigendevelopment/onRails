import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3089 slice 5: research/references/competitor-scan.md, loaded from SKILL.md's "Competitor scan" once step 0 is done.
// The scenario: the comparison list from step 1 already exists, and a gap found in that earlier research needs its
// evidence. The reader looks for steps 2 to 4: the source each comparison needs, the comparison fields, and the line
// between complaints users made (observed, quoted and linked) and the gaps drawn from them (inferred). A shorter read
// must keep all of those, the step 0 hand-off, and every later step for the alternate route (a full scan, write-up on).
const SOURCE = ".agents/skills/research/references/competitor-scan.md";
const COPY = ".claude/skills/research/references/competitor-scan.md";
const SKILL = ".agents/skills/research/SKILL.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// The whole file on 42d8d9313 (and on aimain db271163), which every caller read whole.
const BEFORE_BYTES = 1324;

const text = read(SOURCE);
const skill = read(SKILL);
const entry = skill.split(/^## Competitor scan\n/m)[1].split(/^## /m)[0];
const step = (n) => text.split("\n").find((l) => l.startsWith(`${n}. **`)) ?? "";

test("AC-1913195-1: WHEN the comparison list already exists THEN steps 2 to 4 keep the source requirements, comparison fields and the observed/inferred split", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  // The caller: SKILL.md's section hands off here after its own step 0, and the reference says so.
  assert.match(entry, /^0\. \*\*Use step 0 above\.\*\*/m);
  assert.match(entry, /Steps 1 to 7 are in `references\/competitor-scan\.md`\. It stays `draft` until its independent fact-check is done\./);
  assert.match(text, /^Steps 1 to 7 of `research`'s "Competitor scan"\. Do `SKILL\.md` step 0 first\.$/m);
  // Step 1 is the list that already exists: 3 to 8 competitors plus the current workaround.
  assert.match(step(1), /^1\. \*\*Find 3 to 8 competitors,\*\* plus the current workaround: a spreadsheet, a general tool, or nothing\.$/);
  // Step 2: the comparison fields, and the source each one needs.
  for (const field of ["strengths", "weaknesses", "its pricing and free tier", "who it's for"]) {
    assert.ok(step(2).includes(field), `step 2 compares ${field}`);
  }
  assert.ok(step(2).endsWith("Check its own site and docs, or say you couldn't."), "step 2 names its source, or says it couldn't check");
  // Step 3: observed complaints, from named sources, quoted short and linked.
  assert.match(step(3), /^3\. \*\*What users complain about:\*\* reviews, forums, app-store comments\. Quote short and link\.$/);
  // Step 4: the gaps are inferred from steps 2 and 3, never quoted as if a user said them.
  assert.match(step(4), /^4\. \*\*The gaps:\*\* what nobody does well, and where this app could stand out, inferred from steps 2 and 3\.$/);
  assert.doesNotMatch(step(4), /[Qq]uote|link/, "a gap is an inference, not a quote");
  // Both feed the write-up and the five lines, where every claim carries its label.
  assert.ok(step(5).includes("Label every claim"), "step 5 labels every claim");
  assert.ok(step(7).includes("what exists, the top complaints, and the gaps"), "step 7 reports complaints and gaps apart");
});

test("AC-1913195-1: WHEN the scan runs on past step 4 THEN the alternate route keeps every write, fact-check and hand-off rule in order", () => {
  const numbers = [...text.matchAll(/^(\d)\. \*\*/gm)].map((m) => Number(m[1]));
  assert.deepEqual(numbers, [1, 2, 3, 4, 5, 6, 7], "seven steps, in order");
  assert.ok(step(5).startsWith("5. **Write it** from the template, with its store, `provenance.json` and index row."));
  assert.ok(step(5).includes("In `repo` mode use `docs/research/competitors.md` (`kickoff/research/competitors.md` before the repo exists)."));
  assert.ok(step(5).includes("under 2 pages"), "the length limit");
  assert.ok(step(5).includes("Rerun `research-path.mjs` at write time, index included, so a scan begun before `git init` gets the current folder."));
  assert.equal(step(6), "6. **Fact-check it in the background,** the same way as `SKILL.md` step 5. Until then it's `draft`. The fact-checker reruns `research-path.mjs` before writing.");
  assert.ok(step(7).startsWith("7. **Bring back five lines** for the MVP topic:"));
  assert.ok(step(7).endsWith("Say it's a draft until the fact-check is done. In `private` mode use step 10's handoff in `SKILL.md` instead."));
  // The destinations named before all survive.
  for (const d of ["`research`", "`SKILL.md` step 0", "`provenance.json`", "`docs/research/competitors.md`", "`kickoff/research/competitors.md`",
    "`research-path.mjs`", "`git init`", "`SKILL.md` step 5", "`draft`", "`private`", "`repo`", "step 10's handoff"]) {
    assert.ok(text.includes(d), `competitor-scan.md still names ${d}`);
  }
  assert.match(text, /^# Competitor scan: the method$/m);
});

test("AC-1913195-2 support: WHEN replaying either route THEN it reads fewer UTF-8 bytes than before", () => {
  // Both routes read SKILL.md's "Competitor scan" section (unchanged) and then the whole reference.
  const head = bytes(entry) + bytes(text);
  const base = bytes(entry) + BEFORE_BYTES;
  assert.ok(bytes(text) < BEFORE_BYTES, `competitor-scan.md is ${bytes(text)} B, under ${BEFORE_BYTES} B`);
  assert.ok(head < base, `the route reads ${head} B, under ${base} B`);
});
