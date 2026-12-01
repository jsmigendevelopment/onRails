// #1113: writing-for-people's check-notes.mjs, the evidence pass for a piece with notes. Every reference resolves,
// every note names its source, one note ID never points at two sources, and with --footnotes no source-only link
// prints its title in the reader's sentence. Each test runs the script on a copy in a temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkText } from "../../.agents/skills/writing-for-people/scripts/check-notes.mjs";
import { readMarkdown } from "../../.agents/skills/writing-for-people/scripts/notes-markdown.mjs";
import { extractBlocks } from "../../.agents/skills/writing-for-people/scripts/prose-extract.mjs";
import { readHtml } from "../../.agents/skills/writing-for-people/scripts/prose-html.mjs";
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
const strays = (file, text, options = {}) => rule(checkText(file, text, { footnotes: true, ...options }), "source-in-prose");

test("AC-1113-1: WHEN --footnotes is set and a paragraph, list item, table cell or caption holds a source-only link THEN it fails with the file, line, paragraph start and title", () => {
  const html = run({ "post.html": fixture("stray.html"), "sources.txt": fixture("sources.txt") }, ["--footnotes", "--sources", "sources.txt", "post.html"]);
  assert.equal(html.code, 1);
  assert.deepEqual(rule(html.findings, "source-in-prose"), [
    [5, '"Review lanes" in "Every change gets a review. Review lanes"'],
    [8, '"Merge times" in "Small steps merge faster, as Merge times shows."'],
    [12, '"Merge table" in "Review Merge table"'],
    [16, '"Review lanes" in "The two lanes. Review lanes"'],
  ]);
  const md = run({ "post.md": fixture("stray.md") }, ["--footnotes", "post.md"]);
  assert.equal(md.code, 1);
  assert.deepEqual(rule(md.findings, "source-in-prose").map(([line]) => line), [3, 7, 11, 13]);
  // The try line: the paragraph's line, the stray title, exit 1.
  const text = run({ "post.html": fixture("stray.html") }, ["--footnotes", "post.html"], { json: false });
  assert.equal(text.code, 1);
  assert.match(text.out, /^post\.html:5 source-in-prose: "Review lanes" in "Every change gets a review\. Review lanes" -> move the source to a note/m);
});

test("AC-1113-2: WHEN a body link's destination is in no note and no source list THEN it passes as an action link", () => {
  const r = run({ "post.md": fixture("stray.md") }, ["--footnotes", "post.md"]);
  assert.ok(!r.findings.some((f) => f.found.includes("Try the example")));
  const page = "Read [the guide](https://docs.example.org/guide) first.[^a]\n\n[^a]: Source: the release notes.\n";
  assert.deepEqual(strays("page.md", page), []);
});

test("AC-1113-3: WHEN a reference has no matching note THEN it fails naming the reference as broken", () => {
  const r = run({ "post.md": "Every change gets a review.[^a]\n\nAlso this.[^b]\n\n[^b]: [Lanes](https://docs.example.org/lanes)\n" }, ["post.md"]);
  assert.equal(r.code, 1);
  assert.deepEqual(rule(r.findings, "broken-ref"), [[1, 'reference "a" has no note']]);
  const html = '<p>A claim.<sup><a href="#fn-b" role="doc-noteref">1</a></sup></p>\n';
  assert.deepEqual(rule(checkText("post.html", html), "broken-ref"), [[1, 'reference "b" has no note']]);
});

test("AC-1113-4: WHEN a note has no link and no source line THEN it fails naming the note as missing its source", () => {
  const page = "A.[^a] B.[^b] C.[^c]\n\n[^a]: We measured it.\n\n[^b]: Measured on one machine.\n    Source: the build log of 2026-11-30.\n\n[^c]: <https://docs.example.org/c>\n";
  const r = run({ "post.md": page }, ["post.md"]);
  assert.equal(r.code, 1);
  assert.deepEqual(rule(r.findings, "note-no-source"), [[3, 'note "a" names no source']]);
  const html = '<p>A.<a href="#fn-a" role="doc-noteref">1</a></p><ol><li id="fn-a">We measured it. <a href="#fnref-a">back</a></li></ol>';
  assert.deepEqual(rule(checkText("post.html", html), "note-no-source"), [[1, 'note "a" names no source']]);
});

test("AC-1113-5: WHEN one note ID is defined twice with different sources THEN it fails naming both; two IDs sharing one source pass", () => {
  const two = "A.[^issue]\n\n[^issue]: [Issue format](https://docs.example.org/issue-format)\n\n[^issue]: [Release decisions](https://docs.example.org/releases)\n";
  const r = run({ "post.md": two }, ["post.md"]);
  assert.equal(r.code, 1);
  assert.deepEqual(rule(r.findings, "note-two-sources"), [[5, 'note "issue" points at https://docs.example.org/issue-format and https://docs.example.org/releases']]);
  const shared = "A.[^a] B.[^b]\n\n[^a]: [Lanes](https://docs.example.org/lanes)\n\n[^b]: [Lanes, again](https://docs.example.org/lanes/)\n";
  const ok = run({ "post.md": shared }, ["post.md"]);
  assert.equal(ok.code, 0);
  assert.deepEqual(ok.findings, []);
});

test("AC-1113-6: WHEN a note is defined but never referenced THEN it warns and exits 0", () => {
  const r = run({ "post.md": "A.[^a]\n\n[^a]: [A](https://docs.example.org/a)\n\n[^spare]: [B](https://docs.example.org/b)\n" }, ["post.md"]);
  assert.equal(r.code, 0);
  assert.deepEqual(r.findings.map((f) => [f.line, f.rule, f.level, f.found]), [[5, "unused-note", "warn", 'note "spare" is never referenced']]);
  const text = run({ "post.md": "[^spare]: [B](https://docs.example.org/b)\n" }, ["post.md"], { json: false });
  assert.equal(text.code, 0);
  assert.match(text.out, /^post\.md:1 unused-note: warn: note "spare" is never referenced/);
});

test("AC-1113-7: WHEN every reference resolves, every note has a source and only action links remain THEN it exits 0 with no output", () => {
  const r = run({ "post.md": fixture("clean.md"), "post.html": fixture("clean.html") }, ["--footnotes", "post.md", "post.html"], { json: false });
  assert.deepEqual([r.code, r.out, r.err], [0, "", ""]);
});

test("AC-1113-8: WHEN --footnotes is not set THEN the source-only rule does not run and the note rules still do", () => {
  const off = run({ "post.html": fixture("stray.html") }, ["post.html"]);
  assert.deepEqual([off.code, off.findings], [0, []]);
  const broken = fixture("stray.html").replace('href="#fn-lanes"', 'href="#fn-gone"');
  const r = run({ "post.html": broken }, ["post.html"]);
  assert.equal(r.code, 1);
  assert.deepEqual(r.findings.map((f) => f.rule).sort(), ["broken-ref", "unused-note"]);
});

test("AC-1113-9: WHEN the input is HTML THEN script, style and nav are ignored, and figcaption, td, th and alt are checked", () => {
  const r = run({ "page.html": fixture("page.html") }, ["--footnotes", "page.html"]);
  assert.deepEqual(rule(r.findings, "source-in-prose"), [
    [10, '"Lane rule" in "Lane Lane rule"'],
    [11, '"the risky lane" in "Risky, see the risky lane"'],
    [14, '"https://docs.example.org/review-lanes" in "Chart, data from https://docs.example.org/review-lanes"'],
    [15, '"Review lanes" in "Lanes. Review lanes"'],
  ]);
  const kinds = readHtml(fixture("page.html")).blocks.map((b) => b.kind);
  for (const kind of ["cell", "alt", "caption"]) assert.ok(kinds.includes(kind), kind);
});

test("AC-1113-10: WHEN the input file is missing or not HTML or Markdown THEN it exits 2 with a usage line", () => {
  for (const [files, args] of [[{}, ["gone.md"]], [{ "notes.txt": "A.[^a]\n" }, ["notes.txt"]], [{}, []], [{ "a.md": "A.\n" }, ["--sources", "gone.txt", "a.md"]], [{ "a.md": "A.\n" }, ["--strict", "a.md"]]]) {
    const r = run(files, args, { json: false });
    assert.equal(r.code, 2, args.join(" "));
    assert.match(r.err, /^Usage: check-notes\.mjs \[--footnotes\]/m);
  }
});

test("AC-1113-11: WHEN steps 5 and 6 of writing-for-people are read THEN step 5 runs check-notes.mjs on the rendered output and step 6 tells the editor it ran on that revision", () => {
  const skill = readFileSync(join(REPO, ".agents/skills/writing-for-people/SKILL.md"), "utf8").replace(/\r\n/g, "\n");
  const step = (n) => skill.split(/^(?=\d+\. \*\*)/m).find((s) => s.startsWith(`${n}. `)) ?? "";
  assert.match(step(5), /check-notes\.mjs --footnotes/);
  assert.match(step(5), /footnotes/);
  assert.match(step(5), /rendered/);
  assert.match(step(6), /check-notes\.mjs/);
  assert.match(step(6), /revision/);
});

// The self-attack (#1113): ways a source title could pass in prose, or a broken note pass.
const NOTE = "\n\n[^a]: [Lanes](https://docs.example.org/lanes)\n";
const HTML_NOTE = '\n<ol><li id="fn-a">Lanes. <a href="https://docs.example.org/lanes">Lanes</a> <a href="#fnref-a">back</a></li></ol>\n';
const attacks = {
  "a reference-style link": ["post.md", `See it.[^a] [Lanes][l]\n\n[l]: https://docs.example.org/lanes${NOTE}`],
  "a shortcut reference link": ["post.md", `See it.[^a] [Lanes]\n\n[lanes]: <https://docs.example.org/lanes>${NOTE}`],
  "an autolink": ["post.md", `See it.[^a] <https://docs.example.org/lanes>${NOTE}`],
  "a bare URL": ["post.md", `See it.[^a] www.docs.example.org/lanes.${NOTE}`],
  "the URL in other case with a trailing slash": ["post.md", `See it.[^a] [Lanes](HTTPS://Docs.Example.ORG/lanes/)${NOTE}`],
  "an entity in the destination": ["post.md", `See it.[^a] [Lanes](https://docs.example.org/l&#97;nes)${NOTE}`],
  "a %-escaped letter": ["post.md", `See it.[^a] [Lanes](https://docs.example.org/%6Canes)${NOTE}`],
  "an HTML link inside Markdown": ["post.md", `See it.[^a] <a href="https://docs.example.org/lanes">Lanes</a>${NOTE}`],
  "an unclosed HTML link inside Markdown": ["post.md", `See it.[^a] <a href="https://docs.example.org/lanes">Lanes${NOTE}`],
  "a link inside image alt text": ["post.md", `See it.[^a]\n\n![Chart [Lanes](https://docs.example.org/lanes)](c.png)${NOTE}`],
  "a lazy line of the note": ["post.md", `See it.[^b] [Lanes](https://docs.example.org/lanes)\n\n[^b]: First line\n[Lanes](https://docs.example.org/lanes)\n`],
  "nested markup in an HTML title": ["post.html", `<p>See it.<a href="#fn-a" role="doc-noteref">1</a> <a href="https://docs.example.org/lanes"><b>La</b><i>nes</i></a></p>${HTML_NOTE}`],
  "an unclosed HTML link": ["post.html", `<p>See it.<a href="#fn-a" role="doc-noteref">1</a> <a href=https://docs.example.org/lanes>Lanes</p>${HTML_NOTE}`],
  "an entity-encoded href": ["post.html", `<p>See it.<a href="#fn-a" role="doc-noteref">1</a> <A HREF="https://docs.example.org/&#108;anes">Lanes</A></p>${HTML_NOTE}`],
  "loose text outside any paragraph": ["post.html", `<div>See it.<a href="#fn-a" role="doc-noteref">1</a> <span><a href="https://docs.example.org/lanes">Lanes</a></span></div>${HTML_NOTE}`],
  "a data-source link to a page no note names": ["post.html", `<p>See it.<a href="#fn-a" role="doc-noteref">1</a> <a data-source href="https://other.example.org/x">Lanes</a></p>${HTML_NOTE}`],
  "a protocol-relative URL with a tracking parameter": ["post.html", `<p>See it.<a href="#fn-a" role="doc-noteref">1</a> <a href=" //docs.example.org/lanes?utm_source=post">Lanes</a></p>${HTML_NOTE}`],
  "a link in an unclosed list item": ["post.html", `<ul><li>See it.<a href="#fn-a" role="doc-noteref">1</a> <a href="https://docs.example.org/lanes">Lanes</a><li>Next</ul>${HTML_NOTE}`],
};
for (const [name, [file, text]] of Object.entries(attacks)) {
  test(`AC-1113-1 self-attack: WHEN a source-only link is written as ${name} THEN it is still found`, () => {
    assert.equal(strays(file, text).length >= 1, true, JSON.stringify(checkText(file, text, { footnotes: true })));
  });
}

const broken = {
  "a note inside a code fence": ["post.md", "A.[^a]\n\n```\n[^a]: [Lanes](https://docs.example.org/lanes)\n```\n", "broken-ref"],
  "a note inside an HTML comment": ["post.md", "A.[^a]\n\n<!--\n[^a]: [Lanes](https://docs.example.org/lanes)\n-->\n", "broken-ref"],
  "a note in indented code": ["post.md", "A.[^a]\n\n    [^a]: [Lanes](https://docs.example.org/lanes)\n", "broken-ref"],
  "a source only inside inline code": ["post.md", "A.[^a]\n\n[^a]: `https://docs.example.org/lanes`\n", "note-no-source"],
  "a note whose only link is the back link": ["post.html", '<p>A.<a href="#fn-a" role="doc-noteref">1</a></p><ol><li id="fn-a">Lanes. <a href="#fnref-a">back</a></li></ol>', "note-no-source"],
  "a note element inside a script": ["post.html", '<p>A.<a href="#fn-a" role="doc-noteref">1</a></p><script>"<li id=\'fn-a\'><a href=\'https://x.example.org\'>x</a></li>"</script>', "broken-ref"],
  "the same ID with sources differing only in the #part": ["post.md", "A.[^a]\n\n[^a]: [L](https://docs.example.org/lanes#one)\n\n[^a]: [L](https://docs.example.org/lanes#two)\n", "note-two-sources"],
  "the same ID in different case": ["post.md", "A.[^A]\n\n[^a]: [L](https://docs.example.org/one)\n\n[^A]: [L](https://docs.example.org/two)\n", "note-two-sources"],
};
for (const [name, [file, text, id]] of Object.entries(broken)) {
  test(`AC-1113-3 to 5 self-attack: WHEN the input has ${name} THEN ${id} is reported`, () => {
    assert.ok(checkText(file, text).some((f) => f.rule === id), JSON.stringify(checkText(file, text)));
  });
}

test("AC-1113-7 self-attack: WHEN a reference sits in inline code or a note marker in an action link's paragraph THEN nothing is reported", () => {
  const page = "Use `[^x]` to add a note. [Try it](https://app.example.com/try).[^a]\n\n[^a]: [Lanes](https://docs.example.org/lanes)\n";
  assert.deepEqual(checkText("post.md", page, { footnotes: true }), []);
});

test("AC-1113-9: WHEN check-prose reads an HTML page THEN its prose comes from the HTML reader, nav and script left out", () => {
  const blocks = extractBlocks("page.html", fixture("page.html"));
  assert.ok(blocks.some((b) => b.kind === "caption" && /Lanes\. Review lanes/.test(b.text)));
  assert.ok(!blocks.some((b) => /Seen|content:/.test(b.text)));
  assert.ok(readMarkdown("a.md", fixture("clean.md")).notes.length === 2);
});

const n = 40_000;
const slow = {
  "repeated <a": "<a ".repeat(n / 3),
  "repeated unclosed <p><a href": '<p><a href="'.repeat(n / 12),
  "deep nesting": "<span>".repeat(n / 6) + "x" + "</div>".repeat(n / 12),
  "many brackets": "[".repeat(n / 2) + "](".repeat(n / 4),
  "an unclosed comment, repeated": "<!--".repeat(n / 4),
  "a long attribute with one quote": `<a title="${"x=".repeat(n / 2)}`,
  "a long line of slashes in a URL": `[^a]: [x](https://e.org${"/".repeat(n)}x)\n`,
  "many list items": "<ul>" + "<li><b>x".repeat(n / 9),
  "many backtick runs": "`` ` ".repeat(n / 5),
  "a note with many blank lines": "[^a]: x\n" + "\n".repeat(n),
  "closing tags with nothing open": "</p></li>".repeat(n / 9),
  "many entities": "&#x41;&amp;".repeat(n / 11),
  "an unclosed CDATA, repeated": "<![CDATA[".repeat(n / 9),
  "many CDATA sections holding tags": "<![CDATA[<a>]]>".repeat(n / 15),
  "many in-page links to no note": '<sup><a href="#x">1</a></sup>'.repeat(n / 29),
};
for (const [name, text] of Object.entries(slow)) {
  test(`AC-1113-9 timing: WHEN the input is ${name}, 40,000 characters, THEN HTML and Markdown each check in under 1 second`, () => {
    for (const file of ["x.html", "x.md"]) {
      const started = performance.now();
      checkText(file, text, { footnotes: true, sources: ["https://e.org/x"] });
      const ms = performance.now() - started;
      assert.ok(ms < 1000, `${file}: ${Math.round(ms)} ms`);
    }
  });
}
