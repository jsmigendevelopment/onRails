import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// #3037 slice 4: a lookup that reuses a dossier decides to skip capture without reading the recording procedure.
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MIRRORS = [".agents/skills/research", ".claude/skills/research"];
const REF = "references/capture.md";
// capture.md at f5881ead8b01 (and on aimain before this change), in UTF-8 bytes: the whole file was the read.
const BEFORE_BYTES = 1341;
// What the eligibility decision reads: the intro with its routing line, then its own section.
const DECIDE_PATH = ["", "What is captured"];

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

// Each phrase is one part of the decision, in the order the reader meets them.
const DECIDE_STEPS = [
  "Load this for a new dossier in `repo` mode below Full, once it passes step 7's check.",
  "Every run of the `research` skill, every research on the strongest tier, and every \"deep research\", \"research properly\" or \"dig into\".",
  "A new dossier in `repo` mode below Full goes on to \"What to do\".",
  "Skip these, as `SKILL.md` step 9 says, and read no further:",
  "a quick lookup (a version, a doc link) or a reused dossier",
  "`private` mode: the dossier is already in the library (step 2);",
  "Full: no offer, no capture, `offered` left unset.",
];

// Each phrase is one recording step that must survive the cut, outside the decision path.
const RECORD_STEPS = [
  "Find the library as `library.md` says (\"Find the library\"), then:",
  "**`[research] library` set** in the personal profile (`~/.onrails/profile.toml`, never `docs/profile.toml`)",
  "check that the repo is private and refuse a public one",
  "read its `research-library.json`, write the entry where it says, run its checks, and open a pull request. Don't ask.",
  "**No library, `offered = false`:** offer once to make a private one. Record the answer, so you never offer again.",
  "**No library, `offered = true`:** skip the capture silently.",
  "its name and link stay out of the project, the board, issues and FYIs. Tell the person the pull request link in the conversation.",
  "Done when the library's checks pass and the pull request is open, or the refusal or the \"no\" is recorded.",
];

test("AC-capture-1: WHEN a lookup reuses an existing dossier THEN the short path identifies the skip and distinguishes a new repo dossier below Full from private and Full cases without loading the recording procedure", () => {
  for (const dir of MIRRORS) {
    const doc = read(`${dir}/${REF}`);
    assert.match(section(doc, ""), /Deciding whether to capture\? Read only this intro and "What is captured"\./, `${dir}: the intro routes the decision to its section`);

    const path = DECIDE_PATH.map((h) => section(doc, h)).join("");
    let at = -1;
    for (const step of DECIDE_STEPS) {
      const next = path.indexOf(step);
      assert.ok(next >= 0, `${dir}: the decision path keeps ${step}`);
      assert.ok(next > at, `${dir}: ${step} comes after the step before it`);
      at = next;
    }
    for (const step of RECORD_STEPS) assert.ok(!path.includes(step), `${dir}: the decision path does not carry ${step}`);

    const record = section(doc, "What to do");
    for (const step of RECORD_STEPS) assert.ok(record.includes(step), `${dir}: the recording keeps ${step}`);
  }
});

test("AC-capture-2: the decision read is smaller than the old whole-file read, and both mirrors and callers agree", () => {
  const docs = MIRRORS.map((dir) => read(`${dir}/${REF}`));
  assert.equal(docs[0], docs[1], "both mirrors carry the same reference");
  const bytes = Buffer.byteLength(DECIDE_PATH.map((h) => section(docs[0], h)).join(""), "utf8");
  assert.ok(bytes < BEFORE_BYTES, `decision read ${bytes} B < ${BEFORE_BYTES} B before`);
  assert.ok(bytes < Buffer.byteLength(docs[0], "utf8"), "decision read is less than the whole file");

  for (const dir of MIRRORS) {
    const skill = read(`${dir}/SKILL.md`);
    assert.match(skill, /\*\*Capture a new dossier to the library\*\* in `repo` mode below Full: follow `references\/capture\.md`\./, `${dir}: step 9 still loads it`);
    assert.match(skill, /^\| `references\/capture\.md` \| Step 9: a new dossier in `repo` mode below Full\. \|$/m, `${dir}: the References row still loads it`);
  }
});
