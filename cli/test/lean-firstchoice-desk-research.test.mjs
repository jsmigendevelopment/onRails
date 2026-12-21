// #3931 slice 4 (M1): the path for appending one source is short. A reader of research's references/desk-research.md,
// in either host's copy, who must append one source row to an existing store reaches the store path, the append-only
// correction rule, the exact sources.csv header and the allowed read statuses without reading the store's file table.
// Reads files only: no store is written and no checker runs.
//
// Reading path, in UTF-8 bytes from the top of the file through the line naming the read statuses. Before this slice
// that path also crossed the file table and the "stores" line: 1,892 bytes (aimain f89b902d).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const COPIES = [".agents/skills/research/references/desk-research.md", ".claude/skills/research/references/desk-research.md"];
const OLD = 1892;
const STATUSES = "`read` `full` or `skimmed`.";
const HEADER = "```\nid,title,location,accessed,read\n```";
// What appending one source never needs: the store's file table and the claims columns.
const UNRELATED = ["| File | What | When |", "`hypotheses.md`", 'Set `"stores": ["desk"]`', "`claims.csv`, exactly:"];

const bytes = (s) => Buffer.byteLength(s, "utf8");
const read = (rel) => readFileSync(join(REPO, rel), "utf8");
/** The text from the top through the end of the line holding `marker`, or null. */
const through = (text, marker) => {
  const i = text.indexOf(marker);
  if (i === -1) return null;
  const end = text.indexOf("\n", i);
  return text.slice(0, end === -1 ? undefined : end + 1);
};

/** The append-one-source path, or the reasons a copy breaks it. */
function path(text) {
  const problems = [];
  const p = through(text, STATUSES);
  if (!p) return { problems: ["no read statuses line"], bytes: null };
  if (!p.includes("keeps its store in `docs/research/<topic>/`")) problems.push("path lost the store location");
  if (!p.includes("Run `research-path.mjs` before writing the store")) problems.push("path lost the research-path step");
  if (!/\*\*Append-only:\*\* add rows at the end; never edit or delete one\. A wrong claim gets a new row saying so, and the dossier text is fixed\./.test(p)) {
    problems.push("path lost the append-only correction rule");
  }
  if (!p.includes(`\`sources.csv\`, exactly:\n\n${HEADER}\n`)) problems.push("path lost the exact sources.csv header");
  if (!/`id` short and stable \(`s12`\); `location` a URL, or a repo path with a commit or tag; `accessed` `YYYY-MM-DD`; `read` `full` or `skimmed`\./.test(p)) {
    problems.push("path lost a column meaning or a read status");
  }
  for (const u of UNRELATED) if (p.includes(u)) problems.push(`path reads unrelated text: ${u}`);
  return { problems, bytes: bytes(p) };
}

test("AC-12281007-4: both copies are equal and keep the commands, linked headings and store rules", () => {
  const [a, b] = COPIES.map(read);
  assert.equal(b, a, "the .claude copy matches the .agents master");
  for (const heading of ["## The store", "## The columns", "## Steps", "## The fact-check"]) assert.ok(a.includes(`\n${heading}\n`), heading);
  assert.ok(a.includes("node .agents/skills/research/scripts/check-research.mjs <dir> --base origin/main"), "check command");
  assert.ok(a.includes("Before you start, check the brief in step 1 of [`research`](../SKILL.md)."), "brief link");
  for (const file of ["briefs/<role>.md", "hypotheses.md", "coverage.md", "sources.csv", "claims.csv", "fact-check.csv", "provenance.json"]) {
    assert.match(a, new RegExp(`^\\| \`${file.replace(/[.<>/]/g, "\\$&")}\` \\|`, "m"), `file table keeps ${file}`);
  }
  assert.ok(a.includes("See `provenance.md`."), "provenance pointer");
  assert.ok(a.includes("(see `measurements.md`)"), "measurements pointer");
  assert.ok(a.includes('Set `"stores": ["desk"]` in `provenance.json`'), "stores rule");
  for (const line of ["id,claim,label,sources,date", "finding,claim,disposition,reason"]) assert.ok(a.includes(line), line);
});

test("AC-12281007-4: on both hosts appending one source reaches header, statuses and append-only rule in fewer bytes", () => {
  for (const rel of COPIES) {
    const r = path(read(rel));
    assert.deepEqual(r.problems, [], rel);
    assert.ok(r.bytes < OLD, `${rel}: append-one-source path ${r.bytes} B < ${OLD} B`);
  }
});

test("AC-12281007-4 catches: overwriting a corrected CSV row", () => {
  const text = read(COPIES[0]);
  const overwrite = text.replace("add rows at the end; never edit or delete one. A wrong claim gets a new row saying so", "fix a wrong row in place");
  assert.notEqual(overwrite, text);
  assert.ok(path(overwrite).problems.some((p) => /append-only/.test(p)), "a rule that allows overwriting a row is caught");
  const header = text.replace("id,title,location,accessed,read", "id,title,url,accessed,read");
  assert.ok(path(header).problems.some((p) => /header/.test(p)), "a changed header is caught");
  const status = text.replace("`read` `full` or `skimmed`.", "`read` `full`, `skimmed` or `partial`.");
  assert.ok(path(status).problems.length > 0, "a changed read status is caught");
  const moved = text.replace(/\n\*\*Append-only:\*\*[^\n]*\n/, "\n").replace("## Steps", `${text.match(/\*\*Append-only:\*\*[^\n]*/)[0]}\n\n## Steps`);
  assert.ok(path(moved).problems.some((p) => /append-only/.test(p)), "an append-only rule moved off the path is caught");
});
