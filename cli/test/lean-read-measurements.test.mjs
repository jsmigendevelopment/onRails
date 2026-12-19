import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// #3037 slice 2: summarising an existing measurement folder reads only its own section, not the collection steps.
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MIRRORS = [".agents/skills/research", ".claude/skills/research"];
const REF = "references/measurements.md";
// measurements.md at f5881ead8b01 (and on aimain before this change), in UTF-8 bytes: the whole file was the read.
const BEFORE_BYTES = 2590;
// What the summarising task reads: the intro with its routing line, its own section, and the finish line.
const SUMMARY_PATH = ["", "Summarise a run", "Done when"];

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

// Each phrase is one step the summary needs: where to write, the raw format and where it lives, exclusions, labels.
const SUMMARY_STEPS = [
  "`research-path.mjs`",
  "`summaries/<machine>.md`",
  "`repo` mode keeps `runs/` and `summaries/` side by side",
  "`private` mode puts `runs/` under the resolved data path, `summaries/` under the store",
  "`results.csv`",
  "`raw/` (logs and tool output, as they came)",
  "run,machine,case,metric,unit,iteration,phase,value,status",
  "`phase` is `warmup` or `measure`. `status` is `ok` or `failed`",
  "**Run folders are append-only.**",
  "Never edit or delete a file in `runs/`",
  "node .agents/skills/research/scripts/check-research.mjs <dir> --base origin/main",
  "in `private` mode the library's checks",
  "**Leave out warm-up and failed rows, and say how many there were.**",
  "Never average across machines; compare them side by side.",
  "`[measured]` (with the run ID)",
  "`[estimated]` (with how)",
  "The review checks this; the checker can't.",
];

// Each phrase is one collection step that must survive the cut, outside the summary path.
const COLLECTION_STEPS = [
  "Run `research-path.mjs` before writing the manifest, runs or summaries.",
  '`"stores": ["measurements"]`',
  '(add `"desk"` when the dossier also reads sources)',
  "`private` mode uses the library schema.",
  "runs/<run-id>/manifest.json    written before the data",
  "`<run-id>` is `YYYY-MM-DD-<short-name>`, like `2027-01-14-cold-start`.",
  "**Write and commit the manifest before the first run**",
  "The checker requires `run`, `created`, `question`, `machine`, `command`, `cases` and `metrics`",
  '"warmup": 3,',
  '"iterations": 20,',
  '"versions": { "tool": "version" }',
  "**Keep every row**, warm-up and failed rows included.",
];

test("AC-measurements-1: WHEN summarising an existing measurement folder THEN the reader finds per-machine summaries, excluded counts and evidence labels without redoing collection and can still locate the append-only raw format", () => {
  for (const dir of MIRRORS) {
    const doc = read(`${dir}/${REF}`);
    const intro = section(doc, "");
    assert.match(intro, /Summarising a run folder that already exists\? Read only "Summarise a run" and "Done when"\./, `${dir}: the intro routes a summary to its section`);

    const path = SUMMARY_PATH.map((h) => section(doc, h)).join("");
    for (const step of SUMMARY_STEPS) assert.ok(path.includes(step), `${dir}: the summary path keeps ${step}`);
    assert.ok(!path.includes("manifest before the first run"), `${dir}: the summary path does not repeat the manifest step`);
    assert.ok(!path.includes('"question"'), `${dir}: the summary path does not carry the manifest template`);
    assert.match(section(doc, "Done when"), /manifest's commit comes before its results, the checker passes, and every number in the dossier is labelled/);

    const collect = section(doc, "Collect a run");
    for (const step of COLLECTION_STEPS) assert.ok(collect.includes(step), `${dir}: collection keeps ${step}`);
    assert.match(collect, /CSV format above\*\* \(Summarise a run, step 2\)/, `${dir}: collection points at the one CSV format`);
    assert.match(collect, /\*\*Then summarise\*\* as "Summarise a run" says/, `${dir}: collection hands on to the summary`);
  }
});

test("AC-measurements-2: the summarising read is smaller than the old whole-file read, and both mirrors and callers agree", () => {
  const docs = MIRRORS.map((dir) => read(`${dir}/${REF}`));
  assert.equal(docs[0], docs[1], "both mirrors carry the same reference");
  const path = SUMMARY_PATH.map((h) => section(docs[0], h)).join("");
  const bytes = Buffer.byteLength(path, "utf8");
  assert.ok(bytes < BEFORE_BYTES, `summary read ${bytes} B < ${BEFORE_BYTES} B before`);
  assert.ok(bytes < Buffer.byteLength(docs[0], "utf8"), "summary read is less than the whole file");

  for (const dir of MIRRORS) {
    assert.match(read(`${dir}/SKILL.md`), /^\| `references\/measurements\.md` \| The dossier rests on numbers you measure yourself\. \|$/m, `${dir}: the References row still loads it`);
    assert.ok(read(`${dir}/references/desk-research.md`).includes("(see `measurements.md`)"), `${dir}: desk research still points at it`);
  }
});
