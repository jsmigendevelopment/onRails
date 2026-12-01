// #1152 (from #1113): check-notes.mjs on a rendered page. It pairs each known renderer's references with its notes,
// reads what a reader sees and fails closed on note markup it can't pair, while check-prose.mjs on the same page
// reports exactly what main be647596 did.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkText } from "../../.agents/skills/writing-for-people/scripts/check-notes.mjs";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { proseFindings, SHAPES } from "./notes-html-corpus.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, ".agents/skills/writing-for-people/scripts/check-notes.mjs");
const fixture = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/notes/${name}`, import.meta.url)), "utf8");
const S = "https://docs.example.org/lanes";

function run(files, args) {
  const dir = tmp("onrails-notes-html-");
  for (const [name, text] of Object.entries(files)) put(dir, name, text);
  const r = spawnSync(process.execPath, [SCRIPT, "--json", ...args], { cwd: dir, encoding: "utf8", env: safeEnv() });
  return { code: r.status, err: r.stderr, findings: r.status === 2 ? null : JSON.parse(r.stdout) };
}
const shown = (findings) => findings.map((f) => [f.line, f.rule, f.found]);
const html = (page, footnotes = true) => shown(checkText("post.html", page, { footnotes }));

test("AC-1152-1: WHEN the input is HTML THEN script, style and nav are ignored, and text in figcaption, td, th and alt is checked", () => {
  const r = run({ "page.html": fixture("page.html") }, ["--footnotes", "page.html"]);
  assert.equal(r.code, 1);
  assert.deepEqual(shown(r.findings), [
    [10, "source-in-prose", '"Lane rule" in "Lane Lane rule"'],
    [11, "source-in-prose", '"the risky lane" in "Risky, see the risky lane"'],
    [14, "source-in-prose", `"${S.replace("lanes", "review-lanes")}" in "Chart, data from ${S.replace("lanes", "review-lanes")}"`],
    [15, "source-in-prose", '"Review lanes" in "Lanes. Review lanes"'],
  ]);
});

test("AC-1152-2: WHEN check-prose.mjs reads any of 30 or more .html page shapes THEN its findings equal main be647596's", () => {
  const main = JSON.parse(fixture("prose-main.json"));
  const names = Object.keys(SHAPES);
  assert.ok(names.length >= 30, `${names.length} shapes`);
  for (const kind of ["nav", "alt-in-note", "title-in-note", "aria-in-note", "cdata-svg", "long-split-12", "long-split-9", "template"]) assert.ok(names.includes(kind), kind);
  assert.deepEqual(Object.keys(main).filter((k) => k !== "exit"), names, "prose-main.json records every shape");
  const head = proseFindings(join(REPO, ".agents/skills/writing-for-people/scripts/check-prose.mjs"));
  assert.equal(head.code, main.exit);
  // Every shape, <template> included: this branch leaves check-prose.mjs's reading of a page as it was.
  for (const name of names) assert.deepEqual(head.byShape[name], main[name], name);
});

test("AC-1152-3: WHEN a pandoc, Hugo or Goldmark, markdown-it or GitHub page is read THEN each reference pairs with its note", () => {
  const prose = '"Review lanes" in "Risky changes get more. Review lanes"';
  const expected = { "pandoc.html": [5, 10], "hugo.html": [5, 12], "markdown-it.html": [2, 8] };
  for (const [name, [stray, note]] of Object.entries(expected)) {
    const r = run({ [name]: fixture(name) }, ["--footnotes", name]);
    assert.equal(r.code, 1, name);
    // No broken reference and no unused note: both of the page's references found their notes.
    assert.deepEqual(shown(r.findings), [[stray, "source-in-prose", prose], [note, "note-no-source", 'note "2" names no source']], name);
  }
  const github = run({ "github.html": fixture("github.html") }, ["--footnotes", "github.html"]);
  assert.deepEqual([github.code, github.findings], [0, []]);
  assert.equal(run({ "post.htm": fixture("github.html") }, ["--footnotes", "post.htm"]).code, 0);
  const broken = fixture("github.html").replace('href="#user-content-fn-lanes"', 'href="#user-content-fn-gone"');
  assert.deepEqual(html(broken).map((f) => f[1]).sort(), ["broken-ref", "unused-note"]);
});

test("AC-1152-4: WHEN a literal [^id] is left in visible text THEN it counts as a reference, and outside code only", () => {
  const note = `<section class="footnotes"><ol><li id="fn-a"><a href="${S}">L</a></li></ol></section>`;
  const page = `<p>Claim.<sup><a href="#fn-a">1</a></sup> Other claim.[^b] Also [^a].</p>\n<p>Write <code>[^c]</code> for a note.</p>${note}`;
  assert.deepEqual(html(page, false), [[1, "broken-ref", 'reference "b" has no note'], [1, "broken-ref", 'reference "a" has no note']]);
});

test("AC-1152-5: WHEN a footnotes container holds notes inside an id'd wrapper THEN each inner item is a note, and one with no source fails", () => {
  const items = `<li id="n1"><a href="${S}">L</a></li><li id="n2">We measured it.</li>`;
  const body = '<p>A.<a href="#n1">1</a> B.<a href="#n2">2</a></p>';
  for (const wrapped of [`<ol id="notes">${items}</ol>`, `<div id="list"><ol>${items}</ol></div>`, `<div id="list"><p id="n1"><a href="${S}">L</a></p><p id="n2">We measured it.</p></div>`]) {
    const r = run({ "post.html": `${body}<section class="footnotes">${wrapped}</section>` }, ["--footnotes", "post.html"]);
    assert.equal(r.code, 1, wrapped);
    assert.deepEqual(shown(r.findings), [[1, "note-no-source", 'note "n2" names no source']], wrapped);
  }
});

test("AC-1152-6: WHEN note-like markup can't be paired and --footnotes is set THEN notes-unrecognised, exit 1", () => {
  const pages = {
    '<p>Claim.<sup><a href="#note-1">1</a></sup></p><aside id="note-1" role="doc-footnote">We measured it once.</aside>': "a note with no footnotes container and no back link",
    '<p>Claim.</p><section class="footnotes"><p>1. We measured it.</p></section>': "a footnotes container with no note in it",
    [`<p>Claim.</p><section class="footnotes"><ol><li>We measured it. <a href="${S}">L</a></li></ol></section>`]: "a note with no id in a footnotes container",
    [`<p>Claim.<sup><a href="#N1">1</a></sup></p><section class="footnotes"><ol><li id="n1"><a href="${S}">L</a></li></ol></section>`]: "a note reference to #N1 that matches no note",
    '<p>Claim.<a href="https://e.org/n" role="doc-noteref">1</a></p>': "a note reference that leads out of the page",
    '<p>Claim. <a href="#fnref-a" role="doc-backlink">back</a></p>': "a back link to #fnref-a outside any note",
  };
  for (const [page, what] of Object.entries(pages)) {
    const r = run({ "post.html": page }, ["--footnotes", "post.html"]);
    assert.equal(r.code, 1, page);
    assert.ok(r.findings.some((f) => f.rule === "notes-unrecognised" && f.found === what && f.level === "block"), JSON.stringify(r.findings));
  }
  // Roles, classes and id forms match in any case.
  const upper = '<P>Claim.<SUP CLASS="Footnote-Ref"><A HREF="#FN1">1</A></SUP></P><DIV CLASS="FootNotes" ROLE="DOC-ENDNOTES"><OL><LI ID="FN1" CLASS="footnote-ITEM">We measured.</LI></OL></DIV>';
  assert.deepEqual(html(upper), [[1, "note-no-source", 'note "1" names no source']]);
});
