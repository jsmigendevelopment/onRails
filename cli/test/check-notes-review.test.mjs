// PR #1147 review round 1 (#1113): a [^id] left as text on a rendered page, check-prose reading HTML as fully as
// main did, time on 200 KB inputs, what counts as a note, and other renderers' footnote forms.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkText } from "../../.agents/skills/writing-for-people/scripts/check-notes.mjs";
import { readHtml } from "../../.agents/skills/writing-for-people/scripts/prose-html.mjs";
import { only, project, run } from "./check-prose-helpers.mjs";

const fixture = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/notes/${name}`, import.meta.url)), "utf8");
const rules = (file, text, options) => checkText(file, text, options).map((f) => [f.line, f.rule, f.found]);
const NOTE = '<ol><li id="fn-a"><a href="https://docs.example.org/lanes">Lanes</a> <a href="#fnref-a">back</a></li></ol>';

test("PR #1147 review 1 (AC-1113-3): WHEN a rendered page prints [^b] as text with no note THEN it is a broken reference", () => {
  const page = `<p>Claim.<a href="#fn-a" role="doc-noteref">1</a> Other claim.[^b]</p>${NOTE}`;
  assert.deepEqual(rules("post.html", page), [[1, "broken-ref", 'reference "b" has no note']]);
  // In code it is an example, not a reference.
  assert.deepEqual(rules("post.html", `<p>Claim.<a href="#fn-a" role="doc-noteref">1</a> Write <code>[^b]</code>.</p>${NOTE}`), []);
});

const ticketPages = {
  "an alt in a note": '<ol><li id="fn-a">See the chart. <img alt="Open a ticket chart" src="x.png"> <a href="https://e.org/x">x</a></li></ol>',
  "an alt in a confirmed note": '<ol><li id="fn-a">See it. <img alt="Open a ticket chart" src="x.png"> <a href="https://e.org/x">x</a> <a href="#fnref-a">back</a></li></ol>',
  "a title in a note": '<ol><li id="fn-a">See it. <a title="Open a ticket" href="https://e.org/x">x</a> <a href="#fnref-a">back</a></li></ol>',
  "an aria-label in a note": '<ol><li id="fn-a">See it. <span aria-label="Open a ticket">x</span> <a href="#fnref-a">back</a></li></ol>',
  "nav text": "<nav>Open a ticket</nav><p>Body text here.</p>",
};
for (const [name, page] of Object.entries(ticketPages)) {
  test(`PR #1147 review 2: WHEN check-prose reads a page with "ticket" in ${name} THEN it reports the term and exits 1, as main did`, () => {
    const r = run(project({ files: { "page.html": page } }), ["page.html"]);
    assert.deepEqual(only(r.findings, "term").map((f) => f.found), ["ticket"]);
    assert.equal(r.code, 1);
  });
}

test("PR #1147 review 2: WHEN the notes check reads a page THEN nav is left out, and check-prose's reader keeps it", () => {
  const page = '<nav><a href="https://docs.example.org/lanes">Lanes</a></nav>';
  assert.equal(readHtml(page, { notes: true }).links.length, 0);
  assert.equal(readHtml(page).links.length, 1);
});

const big = 200_000;
const heavy = {
  "a paragraph full of source links (Markdown)": ["x.md", `See it.[^a] ${"[a](https://e.org/x) ".repeat(big / 21)}\n\n[^a]: [x](https://e.org/x)\n`],
  "a paragraph full of source links (HTML)": ["x.html", `<p>${'<a href="https://e.org/x">a</a> '.repeat(big / 33)}</p>`],
  "one note ID repeated (HTML)": ["x.html", `<div class="footnotes">${'<li id="fn-a"><a href="https://e.org/x">x</a> <a href="#fnref-a">b</a></li>'.repeat(big / 75)}</div>`],
  "one note ID repeated (Markdown)": ["x.md", "[^a]: [x](https://e.org/x)\n\n".repeat(big / 28)],
};
for (const [name, [file, text]] of Object.entries(heavy)) {
  test(`PR #1147 review 4: WHEN the input is ${name}, 200 KB, THEN it checks in under 1 second`, () => {
    const started = performance.now();
    const found = checkText(file, text, { footnotes: true, sources: ["https://e.org/x"] });
    const ms = performance.now() - started;
    assert.ok(found.length > 0, "the input gives findings");
    assert.ok(ms < 1000, `${Math.round(ms)} ms`);
  });
}

test("PR #1147 review 5: WHEN an element has a note's id but no back link and no footnotes container THEN it stays prose and its source link is reported", () => {
  const page = `<p id="fn-intro">Every change gets a review. <a href="https://docs.example.org/lanes">Review lanes</a></p>\n<p>A.<a href="#fn-a" role="doc-noteref">1</a></p>\n${NOTE}`;
  assert.deepEqual(rules("post.html", page, { footnotes: true }), [[1, "source-in-prose", '"Review lanes" in "Every change gets a review. Review lanes"']]);
  const marked = `<div role="doc-endnote" id="fn-intro"><p>Intro. <a href="https://docs.example.org/lanes">Review lanes</a></p></div>\n<p>A.<a href="#fn-a" role="doc-noteref">1</a></p>\n${NOTE}`;
  assert.deepEqual(rules("post.html", marked, { footnotes: true }).map(([line, rule]) => [line, rule]), [[1, "notes-unrecognised"], [1, "source-in-prose"]]);
  // Inside a footnotes container no back link is needed.
  const contained = '<p>A.<a href="#fn-a" role="doc-noteref">1</a></p><section class="footnotes"><ol><li id="fn-a"><a href="https://e.org/x">x</a></li></ol></section>';
  assert.deepEqual(rules("post.html", contained, { footnotes: true }), []);
});

for (const renderer of ["pandoc", "hugo", "markdown-it"]) {
  test(`PR #1147 review 6: WHEN a ${renderer} page is checked THEN its notes and references are read like any other`, () => {
    const doc = readHtml(fixture(`${renderer}.html`), { notes: true });
    assert.deepEqual(doc.notes.map((n) => n.id), ["1", "2"]);
    assert.deepEqual(doc.refs.map((r) => r.id), ["1", "2"]);
    assert.deepEqual(rules(`${renderer}.html`, fixture(`${renderer}.html`), { footnotes: true }).map(([, rule, found]) => [rule, found.split(" in ")[0]]), [
      ["source-in-prose", '"Review lanes"'],
      ["note-no-source", 'note "2" names no source'],
    ]);
  });
}

test("PR #1147 review 6: WHEN --footnotes is set and note-like markup matches no known form THEN notes-unrecognised fails it", () => {
  const r = checkText("unknown.html", fixture("unknown.html"), { footnotes: true });
  assert.deepEqual(r.filter((f) => f.rule === "notes-unrecognised").map((f) => [f.line, f.level]), [[4, "block"]]);
  assert.match(r[0].found, /#note-1/);
  // A known form gives no such finding, and without --footnotes the rule doesn't run.
  assert.ok(!checkText("p.html", fixture("pandoc.html"), { footnotes: true }).some((f) => f.rule === "notes-unrecognised"));
  assert.deepEqual(checkText("unknown.html", fixture("unknown.html")), []);
});

// Round 2 self-attack: note markup in other letter cases, and note parts out of place, never pass unchecked.
const odd = {
  "an upper-case note id and reference": [`<p>A.<sup><a href="#FN-A" ROLE="DOC-NOTEREF">1</a></sup> <a href="https://docs.example.org/lanes">Lanes</a></p><ol><li ID="FN-A"><a href="https://docs.example.org/lanes">Lanes</a> <a href="#FNREF-A">back</a></li></ol>`, "source-in-prose"],
  "a back link outside any note": ['<p>A. <a href="#fnref-a" role="doc-backlink">back</a></p>', "notes-unrecognised"],
  "a marked reference that leads out of the page": ['<p>A.<a href="https://e.org/n1" class="footnote-ref">1</a></p>', "notes-unrecognised"],
  "a footnote item with no id": ['<p>A.</p><section class="footnotes"><ol><li class="footnote-item"><a href="https://e.org/x">x</a></li></ol></section>', "notes-unrecognised"],
};
for (const [name, [page, id]] of Object.entries(odd)) {
  test(`PR #1147 round 2 self-attack: WHEN a page has ${name} THEN ${id} is reported`, () => {
    assert.ok(checkText("post.html", page, { footnotes: true }).some((f) => f.rule === id), JSON.stringify(checkText("post.html", page, { footnotes: true })));
  });
}

test("PR #1147 round 2 self-attack: WHEN the notes scripts are read THEN they hold no hidden character (a byte order mark is written as \uFEFF)", async () => {
  const { invisible } = await import("../../.agents/skills/writing-for-people/scripts/prose-rules.mjs");
  for (const name of ["check-notes", "notes-markdown", "prose-html", "html-notes"]) {
    const path = fileURLToPath(new URL(`../../.agents/skills/writing-for-people/scripts/${name}.mjs`, import.meta.url));
    assert.deepEqual(invisible(name, readFileSync(path, "utf8"), "block"), [], name);
  }
});
