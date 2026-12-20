import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// #3037 slice 3: an author with a finished draft reads only the checking steps, not the option-writing ones.
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MIRRORS = [".agents/skills/research", ".claude/skills/research"];
const REF = "references/dossier.md";
// dossier.md at f5881ead8b01 (and on aimain before this change), in UTF-8 bytes: the whole file was the read.
const BEFORE_BYTES = 1937;
// What the checking task reads: the intro with its routing line and private-mode paths, then its own section.
const CHECK_PATH = ["", "Check and land it"];

function read(path) {
  return readFileSync(`${ROOT}${path}`, "utf8").replaceAll("\r\n", "\n");
}

/** "" is the text before the first ## heading; any other name is that ## section, heading included. */
function section(doc, heading) {
  const parts = doc.split(/^(?=## )/m);
  if (heading === "") return parts[0];
  const part = parts.find((text) => text.startsWith(`## ${heading}\n`));
  assert.ok(part, `missing ## ${heading}`);
  return part;
}

// Each phrase is one step the checking path needs, in the order the author meets them.
const CHECK_STEPS = [
  "In `private` mode use the library's resolved paths in steps 3–5 and its index, checks and pull request in steps 6–8",
  "Before each write in steps 3–6, run `research-path.mjs` and use the folder it returns",
  "5. **Fact-check before anyone acts on it.**",
  "A fresh session, on another model if you have one, checks every claim and writes `fact-check.csv`",
  "Each finding gets fixed, disputed or accepted, with a reason. Until then the dossier is `draft`.",
  "Its role goes in provenance too (step 4).",
  "6. **Add its row to the index:**",
  "the question, the decision it fed, the date, the status, the re-check date and the author's model and effort",
  "Use the manifest for a library row.",
  "7. **Check it.**",
  "`node .agents/skills/research/scripts/check-research.mjs docs/research/` on the returned folder. Done when it passes.",
  "8. **Commit with the research trailers**",
  "`Research-Model: <exact ID>` and `Research-Effort: <effort or unknown>`, in the commit and the pull request",
  "Then go back to `SKILL.md` step 9.",
];

// Each phrase is one drafting step that must survive the cut, outside the checking path.
const DRAFT_STEPS = [
  "3. **Write the dossier** from the `idea` skill's `templates/research.md`.",
  "Include at least three options, a label for every claim, a recommendation with its confidence, and what would change the answer.",
  "Report only what's new against the brief's KNOWN list",
  "name a KNOWN item only to say the research changes it",
  "In `repo` mode write to `docs/research/<topic>.md` with its store in `docs/research/<topic>/` (`desk-research.md`).",
  "4. **Record provenance.** In `repo` mode use `docs/research/<topic>/provenance.json`.",
  "Record the exact model ID, effort, harness, dates and brief for every role (`provenance.md`).",
  "Use `unknown` when the session doesn't show it. Never guess.",
];

test("AC-dossier-1: WHEN the draft is ready for fact checking THEN the reader can locate independent verification, the index, check command and trailers in order without repeating the option-writing instructions", () => {
  for (const dir of MIRRORS) {
    const doc = read(`${dir}/${REF}`);
    assert.match(section(doc, ""), /Draft written and its provenance recorded\? Read only this intro and "Check and land it"\./, `${dir}: the intro routes a finished draft to its section`);

    const path = CHECK_PATH.map((h) => section(doc, h)).join("");
    let at = -1;
    for (const step of CHECK_STEPS) {
      const next = path.indexOf(step);
      assert.ok(next >= 0, `${dir}: the checking path keeps ${step}`);
      assert.ok(next > at, `${dir}: ${step} comes after the step before it`);
      at = next;
    }
    assert.ok(!path.includes("at least three options"), `${dir}: the checking path does not repeat the option-writing step`);
    assert.ok(!path.includes("templates/research.md"), `${dir}: the checking path does not carry the template step`);

    const draft = section(doc, "Write the draft");
    for (const step of DRAFT_STEPS) assert.ok(draft.includes(step), `${dir}: drafting keeps ${step}`);
  }
});

test("AC-dossier-2: the checking read is smaller than the old whole-file read, and both mirrors and callers agree", () => {
  const docs = MIRRORS.map((dir) => read(`${dir}/${REF}`));
  assert.equal(docs[0], docs[1], "both mirrors carry the same reference");
  const bytes = Buffer.byteLength(CHECK_PATH.map((h) => section(docs[0], h)).join(""), "utf8");
  assert.ok(bytes < BEFORE_BYTES, `checking read ${bytes} B < ${BEFORE_BYTES} B before`);
  assert.ok(bytes < Buffer.byteLength(docs[0], "utf8"), "checking read is less than the whole file");

  for (const dir of MIRRORS) {
    const skill = read(`${dir}/SKILL.md`);
    assert.ok(skill.includes("Load `references/dossier.md` before step 3"), `${dir}: the How pointer still loads it`);
    assert.match(skill, /^\| `references\/dossier\.md` \| Steps 3 to 8: a new dossier after step 2's receipt check\. \|$/m, `${dir}: the References row still loads it`);
  }
});
