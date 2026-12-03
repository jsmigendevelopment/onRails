// #1152 self-attack: ways a source title in prose, a broken note or a note with no source could pass on a rendered
// page, the time each input shape takes, and the scripts' own text. Each case marked "fixed" failed before its fix.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkText } from "../../.agents/skills/writing-for-people/scripts/check-notes.mjs";
import { invisible } from "../../.agents/skills/writing-for-people/scripts/prose-rules.mjs";

const S = "https://docs.example.org/lanes";
const REF = '<sup><a href="#fn-a">1</a></sup>';
const NOTE = `<section class="footnotes"><ol><li id="fn-a"><a href="${S}">Lanes</a> <a href="#fnref-a">back</a></li></ol></section>`;
const rules = (page) => checkText("post.html", page, { footnotes: true }).map((f) => f.rule);

const strays = {
  "a <!-- inside a script string (fixed)": `<script>var a = "<!--";</script><p>Stray <a href="${S}">Lanes</a></p><!-- -->`,
  "an empty <!--> comment (fixed)": `<!--><p>Stray <a href="${S}">Lanes</a></p><!-- -->`,
  "a lower-case <![cdata[ (fixed)": `<![cdata[ x ]]><p>Stray <a href="${S}">Lanes</a></p>]]>`,
  "a link inside <pre> and <code>": `<pre><code><a href="${S}">Lanes</a></code></pre>`,
  "a bare URL in the text": `<p>Data from ${S}.</p>`,
  "a URL in a title attribute": `<p><abbr title="See ${S}">Lanes</abbr></p>`,
  "an entity and a %-escape in the href": `<p><a href="https://docs.example.org/l&#97;n%65s">Lanes</a></p>`,
  "a <p id> with a note's form": `<p id="fn-intro">Every change. <a href="${S}">Lanes</a></p>`,
  "an unclosed <a> and upper-case tags": `<P>Stray <A HREF='${S}'>Lanes</P>`,
  "a link in a table cell with no closing tags": `<table><tr><td>One<td>Two <a href="${S}">Lanes</a></table>`,
};
for (const [name, body] of Object.entries(strays)) {
  test(`AC-1152-1 self-attack: WHEN a source title is printed by ${name} THEN source-in-prose is reported`, () => {
    assert.ok(rules(`<p>Claim.${REF}</p>${body}${NOTE}`).includes("source-in-prose"), body);
  });
}

const broken = {
  "a note inside a comment": [`<p>A.${REF}</p><!--${NOTE}-->`, "broken-ref"],
  "a note inside a <template>": [`<p>A.${REF}</p><template>${NOTE}</template>`, "broken-ref"],
  "a note inside CDATA": [`<p>A.${REF}</p><![CDATA[${NOTE}]]>`, "broken-ref"],
  "a source only inside a comment in the note": [`<p>A.${REF}</p>${NOTE.replace(`<a href="${S}">Lanes</a>`, `<!-- ${S} -->`)}`, "note-no-source"],
  "a source only inside a script in the note": [`<p>A.${REF}</p>${NOTE.replace(`<a href="${S}">Lanes</a>`, `<script>"${S}"</script>`)}`, "note-no-source"],
  "a source only inside CDATA in the note (fixed)": [`<p>A.${REF}</p>${NOTE.replace(`<a href="${S}">Lanes</a>`, `<![CDATA[<a href="${S}">Lanes</a>]]>`)}`, "note-no-source"],
  "a source only as a back link": [`<p>A.${REF}</p>${NOTE.replace(`<a href="${S}">Lanes</a>`, "Rain.")}`, "note-no-source"],
  "an unclosed second item with no source": [`<p>A.${REF} B.<sup><a href="#fn-b">2</a></sup></p>${NOTE.replace("</li>", '<li id="fn-b">No source.')}`, "note-no-source"],
  "one ID with two sources": [`<p>A.${REF}</p>${NOTE.replace("</ol>", '<li id="fn-a"><a href="https://other.example.org/">O</a></li></ol>')}`, "note-two-sources"],
  "a reference to a different case": [`<p>A.<sup><a href="#FN-A">1</a></sup></p>${NOTE}`, "broken-ref"],
  "a reference to a wrapper id": [`<p>A.<a href="#w">1</a></p><section class="footnotes"><ol id="w"><li id="fn-a">Rain. <a href="${S}">L</a></li></ol></section>`, "notes-unrecognised"],
};
for (const [name, [page, rule]] of Object.entries(broken)) {
  test(`AC-1152-5 self-attack: WHEN the page has ${name} THEN ${rule} is reported`, () => {
    assert.ok(rules(page).includes(rule), JSON.stringify(checkText("post.html", page, { footnotes: true })));
  });
}

test("AC-1152-3 self-attack: WHEN a note holds a nested list, a %-escaped reference or a GitHub heading THEN it still pairs with no finding", () => {
  const nested = NOTE.replace("</li></ol>", "<ul><li>one</li><li>two</li></ul></li></ol>");
  const escaped = `<p>A.<sup><a href="#fn%2Da">1</a></sup></p>${NOTE}`;
  const heading = `<p>A.${REF}</p>${NOTE.replace("<ol>", '<h2 id="footnote-label">Footnotes</h2><ol>')}`;
  for (const page of [`<p>A.${REF}</p>${nested}`, escaped, heading]) assert.deepEqual(checkText("post.html", page, { footnotes: true }), [], page);
});

test("AC-1152-7 self-attack: WHEN a note holds 150,000 links in a nested item THEN no RangeError is thrown", () => {
  const page = `<p>A.${REF}</p><section class="footnotes"><ol><li id="fn-a"><ul><li>${'<a href="https://e.org/x">a</a>'.repeat(150_000)}</li></ul></li></ol></section>`;
  assert.deepEqual(checkText("post.html", page, { footnotes: true }), []);
});

// Each input shape at a given size. A shape that grows by repeating a piece repeats it to about `size` characters.
function shapes(size) {
  const rep = (s) => s.repeat(Math.ceil(size / s.length));
  const link = '<a href="https://e.org/x">a</a>';
  return {
    "nested note-like spans with links": rep(`<span id="fn-a">${link}`),
    "a paragraph full of source links": `<p>A.${REF} ${rep(`${link} `)}</p>${NOTE}`,
    "deep footnotes containers": rep('<div class="footnotes"><div id="w">') + `<p id="x">${link}</p>`,
    "deep id-less items in a container": `<section class="footnotes">${rep("<ol><li>")}${link}`,
    "many notes with one id": `<section class="footnotes"><ol>${rep(`<li id="fn-a">${link}</li>`)}</ol></section>`,
    "many in-page references": `<p>${rep('<sup><a href="#fn-a">1</a></sup>')}</p>${NOTE}`,
    "many literal references": `<p>${rep("Claim.[^a] ")}</p>`,
    "many bare URLs": `<p>${rep("www.e.org/x ")}</p>`,
    "many unclosed comments and scripts": rep("<!--<script><style><![CDATA[<!x"),
    "many closing tags with nothing open": rep("</div></li>"),
    "a long attribute name": `<a ${rep("x")}>`,
    "many implied list items": `<ul>${rep("<li>a <a href='https://e.org/x'>a</a>")}</ul>`,
  };
}
const small = shapes(400_000), large = shapes(1_600_000);
// The time of one check, as the mean of `reps` checks in a row.
const time = (text, reps) => {
  const started = performance.now();
  for (let i = 0; i < reps; i++) checkText("x.html", text, { footnotes: true, sources: ["https://e.org/x"] });
  return (performance.now() - started) / reps;
};
for (const name of Object.keys(small)) {
  test(`AC-1152-7: WHEN the page is ${name} THEN 1.6 MB takes at most 8 times as long as 400 KB, and under 10 seconds`, () => {
    // As in check-notes-attack.test.mjs: four times the input takes about 4 times as long on a linear path and about
    // 16 on a quadratic one. Each sample repeats the check until the 400 KB one lasts about 150 ms, so load pauses
    // both sizes alike; the best of at least three samples each, and up to nine while the ratio is over 8.
    const one = Math.min(time(small[name], 1), time(small[name], 1), time(small[name], 1));
    const reps = Math.max(1, Math.ceil(150 / one));
    let base = Infinity, grown = Infinity;
    for (let i = 0; i < 9 && (i < 3 || (grown / base > 8 && grown < 10_000)); i++) {
      base = Math.min(base, time(small[name], reps));
      grown = Math.min(grown, time(large[name], reps));
    }
    assert.ok(grown / base <= 8, `400 KB ${base.toFixed(1)} ms, 1.6 MB ${grown.toFixed(1)} ms, ${reps} a sample`);
    assert.ok(grown < 10_000, `1.6 MB ${Math.round(grown)} ms`);
  });
}

test("#1152 pitfall: WHEN the HTML notes scripts and tests are read THEN they hold no hidden character", () => {
  const scripts = ["check-notes", "notes-html", "notes-html-forms", "notes-html-hide"].map((n) => `../../.agents/skills/writing-for-people/scripts/${n}.mjs`);
  for (const path of [...scripts, "./check-notes-html.test.mjs", "./check-notes-html-attack.test.mjs", "./check-notes-html-rare.test.mjs", "./notes-html-corpus.mjs"]) {
    const text = readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
    assert.deepEqual(invisible(path, text, "block"), [], path);
  }
});
