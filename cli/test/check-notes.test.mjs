// #1151 (part of #1113): writing-for-people's check-notes.mjs on Markdown. Every reference resolves, every note names
// its source, one note ID never points at two sources, and with --footnotes no source-only link prints its title in
// the reader's sentence. Each CLI test runs the script on files in a temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkText } from "../../.agents/skills/writing-for-people/scripts/check-notes.mjs";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, ".agents/skills/writing-for-people/scripts/check-notes.mjs");
const fixture = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/notes/${name}`, import.meta.url)), "utf8");

/** Writes files ({ name: text }) to a temp folder and runs the script there; with --json the findings are parsed. */
function run(files, args, { json = true } = {}) {
  const dir = tmp("onrails-notes-");
  for (const [name, text] of Object.entries(files)) put(dir, name, text);
  const r = spawnSync(process.execPath, [SCRIPT, ...(json ? ["--json"] : []), ...args], { cwd: dir, encoding: "utf8", env: safeEnv() });
  return { code: r.status, out: r.stdout, err: r.stderr, findings: json && r.status !== 2 ? JSON.parse(r.stdout) : null };
}
const rule = (findings, id) => findings.filter((f) => f.rule === id).map((f) => [f.line, f.found]);
const RAIN = "[Rainfall](https://weather.example.org/rainfall)";

test("AC-1151-1: WHEN --footnotes is set and a paragraph, list item, table cell or caption holds a source-only link THEN it fails with the file, line, paragraph start and title", () => {
  const r = run({ "post.md": fixture("stray.md"), "sources.txt": fixture("sources.txt") }, ["--footnotes", "--sources", "sources.txt", "post.md"]);
  assert.equal(r.code, 1);
  assert.deepEqual(rule(r.findings, "source-in-prose"), [
    [3, '"Rainfall" in "Most beds need water twice a week. Rainfall"'],
    [7, '"the rainfall page" in "Mulch keeps the soil damp, as the rainfall page shows."'],
    [11, '"https://weather.example.org/rainfall/" in "Herbs"'],
    [13, '"Rainfall" in "Chart from Rainfall"'],
    [15, '"Soil survey" in "Beds, after Soil survey"'],
  ]);
  assert.ok(r.findings.every((f) => f.file === "post.md" && f.level === "block"));
  const text = run({ "post.md": fixture("stray.md") }, ["--footnotes", "post.md"], { json: false });
  assert.equal(text.code, 1);
  assert.match(text.out, /^post\.md:3 source-in-prose: "Rainfall" in "Most beds need water twice a week\. Rainfall" -> move the source to a note/m);
});

test("AC-1151-2: WHEN a body link's destination is in no note and no source list THEN it passes as an action link", () => {
  const r = run({ "post.md": fixture("stray.md") }, ["--footnotes", "post.md"]);
  assert.ok(!r.findings.some((f) => /planner|Soil survey/.test(f.found)), JSON.stringify(r.findings));
  const page = "Read [the guide](https://docs.example.org/guide) first.[^a]\n\n[^a]: Source: the release notes.\n";
  assert.deepEqual(checkText("page.md", page, { footnotes: true }), []);
});

test("AC-1151-3: WHEN a reference has no matching note THEN it fails naming the reference as broken", () => {
  const r = run({ "post.md": `Beds need water.[^a]\n\nClay holds it.[^b]\n\n[^b]: ${RAIN}\n` }, ["post.md"]);
  assert.equal(r.code, 1);
  assert.deepEqual(rule(r.findings, "broken-ref"), [[1, 'reference "a" has no note']]);
});

test("AC-1151-4: WHEN a note has no link and no source line THEN it fails naming the note as missing its source", () => {
  const page = "A.[^a] B.[^b] C.[^c]\n\n[^a]: We measured it.\n\n[^b]: Measured on one plot.\n    Source: the county soil report.\n\n[^c]: <https://soil.example.org/c>\n";
  const r = run({ "post.md": page }, ["post.md"]);
  assert.equal(r.code, 1);
  assert.deepEqual(rule(r.findings, "note-no-source"), [[3, 'note "a" names no source']]);
});

test("AC-1151-5: WHEN one note ID is defined twice with different sources THEN it fails naming both; two IDs sharing one source pass", () => {
  const two = "A.[^soil]\n\n[^soil]: [Survey](https://soil.example.org/survey)\n\n[^soil]: [Map](https://soil.example.org/map)\n";
  const r = run({ "post.md": two }, ["post.md"]);
  assert.equal(r.code, 1);
  assert.deepEqual(rule(r.findings, "note-two-sources"), [[5, 'note "soil" points at https://soil.example.org/survey and https://soil.example.org/map']]);
  const shared = `A.[^a] B.[^b]\n\n[^a]: ${RAIN}\n\n[^b]: [Rainfall, again](https://weather.example.org/rainfall/)\n`;
  const ok = run({ "post.md": shared }, ["post.md"]);
  assert.deepEqual([ok.code, ok.findings], [0, []]);
});

test("AC-1151-6: WHEN a note is defined but never referenced THEN it warns and exits 0", () => {
  const r = run({ "post.md": `A.[^a]\n\n[^a]: ${RAIN}\n\n[^spare]: [Map](https://soil.example.org/map)\n` }, ["post.md"]);
  assert.equal(r.code, 0);
  assert.deepEqual(r.findings.map((f) => [f.line, f.rule, f.level, f.found]), [[5, "unused-note", "warn", 'note "spare" is never referenced']]);
  const text = run({ "post.md": "[^spare]: [Map](https://soil.example.org/map)\n" }, ["post.md"], { json: false });
  assert.equal(text.code, 0);
  assert.match(text.out, /^post\.md:1 unused-note: warn: note "spare" is never referenced/);
});

test("AC-1151-7: WHEN every reference resolves, every note has a source and only action links remain THEN it exits 0 with no output", () => {
  const r = run({ "post.md": fixture("clean.md") }, ["--footnotes", "post.md"], { json: false });
  assert.deepEqual([r.code, r.out, r.err], [0, "", ""]);
});

test("AC-1151-8: WHEN --footnotes is not set THEN the source-only rule does not run and the note rules still do", () => {
  const off = run({ "post.md": fixture("stray.md") }, ["post.md"]);
  assert.deepEqual([off.code, off.findings], [0, []]);
  const broken = fixture("stray.md").replace("[^rain]\n", "[^gone]\n");
  const r = run({ "post.md": broken }, ["post.md"]);
  assert.equal(r.code, 1);
  assert.deepEqual(r.findings.map((f) => f.rule).sort(), ["broken-ref", "unused-note"]);
});

test("AC-1151-9: WHEN the input file is missing or not Markdown THEN it exits 2 with a usage line", () => {
  // A rendered .html page is read since #1152 (decision 1152-1 replaces 1151-1): check-notes-html.test.mjs covers it.
  const cases = [[{}, ["gone.md"]], [{ "notes.txt": "A.[^a]\n" }, ["notes.txt"]], [{}, []], [{ "a.md": "A.\n" }, ["--sources", "gone.txt", "a.md"]], [{ "a.md": "A.\n" }, ["--strict", "a.md"]]];
  for (const [files, args] of cases) {
    const r = run(files, args, { json: false });
    assert.equal(r.code, 2, args.join(" "));
    assert.match(r.err, /^Usage: check-notes\.mjs \[--footnotes\]/m);
  }
});

test("AC-1151-10: WHEN steps 5 and 6 of writing-for-people are read THEN step 5 runs check-notes.mjs when the piece uses footnotes and step 6 tells the editor it ran on that revision", () => {
  const skill = readFileSync(join(REPO, ".agents/skills/writing-for-people/SKILL.md"), "utf8").replace(/\r\n/g, "\n");
  const step = (n) => skill.split(/^(?=\d+\. \*\*)/m).find((s) => s.startsWith(`${n}. `)) ?? "";
  assert.match(step(5), /footnotes\? Run `node \.agents\/skills\/writing-for-people\/scripts\/check-notes\.mjs --footnotes/);
  assert.match(step(5), /\*\*Done when\*\*[^\n]*check-notes\.mjs` exits 0 on the last revision/);
  assert.match(step(6), /check-notes\.mjs` passed on the revision they read/);
});
