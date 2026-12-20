import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// #3037 slice 1: recording a new role reads only its own sections, not the helper, index or backfill instructions.
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MIRRORS = [".agents/skills/research", ".claude/skills/research"];
const REF = "references/provenance.md";
// provenance.md at f5881ead8b01 (and on aimain before this change), in UTF-8 bytes: the whole file was the read.
const BEFORE_BYTES = 3336;
// What recording the author of a new dossier reads: the intro with its routing line, the role record and the trailers.
const NEW_ROLE_PATH = ["", "Record a role", "In git"];
// What a backfill reads: the same role record, then its own section.
const BACKFILL_PATH = ["", "Record a role", "Backfill an old dossier"];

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

const readPath = (doc, headings) => headings.map((h) => section(doc, h)).join("");

// Each phrase is one step a new role record needs: destination, fields, model, effort and the trailers.
const NEW_ROLE_STEPS = [
  "Run `research-path.mjs` before writing a brief or provenance, including a backfill.",
  "In `private` mode use the library manifest's provenance path, schema and brief path rules (`library.md`).",
  "`docs/research/<topic>/provenance.json` using `provenance.schema.json`",
  '"schema": "research-provenance/1"',
  '"role": "author"',
  '"model": "<exact model ID>"',
  '"effort": "high"',
  '"brief": "briefs/author.md"',
  "**Each role writes its own entry** from what its session reports: the system prompt, model picker or status line.",
  "One entry per role per session.",
  'A value nobody recorded is `"unknown"`. Never leave a field out. Never guess.',
  "**`model`:** the exact ID, lowercase, as the session reports it. Not the marketing name.",
  "**`effort`:** `minimal`, `low`, `medium`, `high`, `xhigh`, `max` or `unknown`.",
  "**`harness`:** the tool, its version, and whether it ran as a subagent.",
  "**`brief`:** the brief's path, committed verbatim before the role started.",
  "The checker fails a role with a missing field, a model with spaces or capitals, an effort outside the list, or an uncommitted brief.",
  "git log --grep '^Research-Model:'",
  "Research-Model: <the author's exact model ID>",
  "Research-Effort: <the author's effort, or unknown>",
];

// Each phrase is a rule outside the new-role path that must survive the cut.
const OTHER_STEPS = {
  "Requested and run": [
    "**The agent that starts a helper or fact-checker** writes `requested`: the model and effort it asked for.",
    "**The helper confirms** the `model` and `effort` it ran on. If they differ from `requested`, keep both and give the reason in `notes`: a fallback model or a capped effort.",
    '"requested": { "model": "<model ID asked for>", "effort": "high" }',
    '"disposition": "fact-check.csv"',
    '"notes": "Ran at medium: the tool capped subagent effort."',
    "The checker also fails a `requested` that differs from the run with no `notes`. It warns when the fact-check ran on the author's model.",
  ],
  "In the index": [
    "`` <model> · <effort> ``",
    "The checker fails a row that doesn't match `provenance.json`.",
  ],
  "Backfill an old dossier": [
    "Write what the record shows: the dossier's notes, its fact-check section, the git log and its trailers.",
    "A co-author line names the committing session, not the research model, so it isn't enough alone.",
    "Everything else is `unknown`, with `notes` saying where you looked.",
  ],
};

test("AC-provenance-1: WHEN recording the author of a new dossier THEN the short path covers the destination, model, effort and trailers while the backfill path still distinguishes unknown facts from recorded ones", () => {
  for (const dir of MIRRORS) {
    const doc = read(`${dir}/${REF}`);
    assert.match(section(doc, ""), /Recording your own role on a new dossier\? Read only "Record a role" and "In git"\./, `${dir}: the intro routes a new role to its sections`);
    assert.match(section(doc, ""), /Backfilling an old dossier\? Read "Record a role" and "Backfill an old dossier"\./, `${dir}: the intro routes a backfill`);
    assert.match(section(doc, ""), /Starting a helper or fact-checker, or writing the index row\? Read "Requested and run" and "In the index" too\./, `${dir}: the intro routes helpers and the index`);

    const path = readPath(doc, NEW_ROLE_PATH);
    for (const step of NEW_ROLE_STEPS) assert.ok(path.includes(step), `${dir}: the new-role path keeps ${step}`);
    assert.ok(!path.includes('"requested"'), `${dir}: the new-role path does not carry the helper example`);
    assert.ok(!path.includes("co-author line"), `${dir}: the new-role path does not carry the backfill steps`);

    // The backfill path keeps both halves: recorded facts from the record, "unknown" for the rest, never a guess.
    const backfill = readPath(doc, BACKFILL_PATH);
    assert.ok(backfill.includes('A value nobody recorded is `"unknown"`. Never leave a field out. Never guess.'), `${dir}: backfill keeps the unknown rule`);
    assert.ok(backfill.includes("Run `research-path.mjs` before writing a brief or provenance, including a backfill."), `${dir}: backfill keeps the destination step`);
    for (const step of OTHER_STEPS["Backfill an old dossier"]) assert.ok(backfill.includes(step), `${dir}: backfill keeps ${step}`);

    for (const [heading, steps] of Object.entries(OTHER_STEPS)) {
      const text = section(doc, heading);
      for (const step of steps) assert.ok(text.includes(step), `${dir}: "${heading}" keeps ${step}`);
    }
  }
});

test("AC-provenance-2: the new-role read is smaller than the old whole-file read, and both mirrors and callers agree", () => {
  const docs = MIRRORS.map((dir) => read(`${dir}/${REF}`));
  assert.equal(docs[0], docs[1], "both mirrors carry the same reference");
  for (const headings of [NEW_ROLE_PATH, BACKFILL_PATH]) {
    const bytes = Buffer.byteLength(readPath(docs[0], headings), "utf8");
    assert.ok(bytes < BEFORE_BYTES, `${headings.join(" + ")} read ${bytes} B < ${BEFORE_BYTES} B before`);
  }

  for (const dir of MIRRORS) {
    assert.match(read(`${dir}/SKILL.md`), /^\| `references\/provenance\.md` \| Writing `provenance\.json`, starting a helper or fact-checker, or backfilling an old dossier\. \|$/m, `${dir}: the References row still loads it`);
    assert.ok(read(`${dir}/references/dossier.md`).includes("(`provenance.md`)"), `${dir}: the dossier steps still point at it`);
    assert.ok(read(`${dir}/references/desk-research.md`).includes("See `provenance.md`."), `${dir}: desk research still points at it`);
  }
});
