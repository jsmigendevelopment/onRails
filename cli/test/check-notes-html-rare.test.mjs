// #1150, from PR #1147's review: rare note and link shapes on a rendered page that check-notes.mjs --footnotes passed
// silently. Each one is now read correctly or flagged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { checkText } from "../../.agents/skills/writing-for-people/scripts/check-notes.mjs";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/writing-for-people/scripts/check-notes.mjs", import.meta.url));
const S = "https://docs.example.org/guide/lanes";
const REF = '<sup id="fnref-a"><a href="#fn-a">1</a></sup>';
const NOTE = `<section class="footnotes"><ol><li id="fn-a"><a href="${S}">L</a> <a href="#fnref-a">back</a></li></ol></section>`;
const shown = (page) => checkText("post.html", page, { footnotes: true }).map((f) => [f.rule, f.found]);
const strays = (page) => shown(page).filter(([rule]) => rule === "source-in-prose").map(([, found]) => found);

test("AC-1150-1: WHEN an inline note with a back link sits in a paragraph's running text THEN its source title is source-in-prose", () => {
  const dir = tmp("onrails-notes-rare-");
  const inline = `<span id="fn-a"><a href="https://example.com/x">Review lanes</a> <a href="#fnref-a">back</a></span>`;
  put(dir, "post.html", `<p>Risky changes get more review.${REF} ${inline}</p>\n`);
  const r = spawnSync(process.execPath, [SCRIPT, "--json", "--footnotes", "post.html"], { cwd: dir, encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 1, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).map((f) => [f.line, f.rule, f.found]), [[1, "source-in-prose", '"Review lanes" in "Risky changes get more review.1"']]);
  // A note that is its own block after the body, or the whole of its paragraph, is still a note (main passes).
  assert.deepEqual(shown(`<p>Claim.${REF}</p><p id="fn-a"><a href="${S}">L</a> <a href="#fnref-a">back</a></p>`), []);
  assert.deepEqual(shown(`<p>Claim.${REF}</p><p>${inline}</p>`), []);
});

test("AC-1150-2: WHEN a page uses .endnotes and .noteref THEN references pair with notes, and a broken one is broken-ref", () => {
  const page = (to, item = `<li id="n1"><a href="${S}">L</a></li>`) =>
    `<p>Claim.<a class="noteref" href="${to}">1</a> See <a href="${S}">Review lanes</a>.</p><section class="endnotes"><ol>${item}</ol></section>`;
  assert.deepEqual(shown(page("#n1")), [["source-in-prose", '"Review lanes" in "Claim.1 See Review lanes."']]);
  assert.deepEqual(shown(page("#n9")).slice(0, 1), [["broken-ref", 'reference "n9" has no note']]);
  // Unpaired markup in the same form fails closed.
  assert.ok(shown(page("#n1", `<li>We measured it. <a href="${S}">L</a></li>`)).some(([rule, found]) => rule === "notes-unrecognised" && found === "a note with no id in a footnotes container"));
  assert.ok(shown(page("https://e.org/n")).some(([rule, found]) => rule === "notes-unrecognised" && found === "a note reference that leads out of the page"));
});

test("AC-1150-3: WHEN an upper-case <![CDATA[ sits in the HTML body, where a browser ends it at the first >, THEN notes-unrecognised is reported", () => {
  const stray = ["notes-unrecognised", "a CDATA section outside SVG or MathML, which a browser ends at the first >"];
  assert.deepEqual(shown(`<p>Claim.${REF} <![CDATA[ x > See <a href="${S}">Review lanes</a>. ]]></p>${NOTE}`), [stray]);
  assert.deepEqual(shown(`<p>Claim.${REF}</p><svg/><![CDATA[ x > <a href="${S}">Review lanes</a> ]]>${NOTE}`), [stray]);
  // Inside SVG or MathML it is a CDATA section, and plain text there stays silent (main passes). One that holds markup,
  // a link or a URL is flagged wherever it sits: SVG is read from the raw text, so it can be wrong (B's review).
  const markup = ["notes-unrecognised", "a CDATA section that holds markup, a link or a URL, which may be shown"];
  for (const root of ["svg", "math"]) {
    assert.deepEqual(shown(`<p>Claim.${REF}</p><${root}><![CDATA[ a > b ]]></${root}>${NOTE}`), [], root);
    assert.deepEqual(shown(`<p>Claim.${REF}</p><${root}><![CDATA[ x > <a href="${S}">Review lanes</a> ]]></${root}>${NOTE}`), [markup], root);
  }
  const body = `<p><![CDATA[ x > See <a href="${S}">Review lanes</a>. ]]></p>`;
  for (const fake of [`<p title="<svg>">Claim.${REF}</p>`, `<p>Claim.${REF}</p><textarea><svg></textarea>`, `<p>Claim.${REF}</p><svg><p>breakout</p>`]) {
    assert.deepEqual(shown(fake + body + NOTE), [markup], fake);
    // A bare www. URL, which the reader also takes as a link, is flagged too (B's round-2 review).
    assert.deepEqual(shown(`${fake}<p><![CDATA[ See www.docs.example.org/guide/lanes for more. ]]></p>${NOTE}`), [markup], `www ${fake}`);
  }
});

test("AC-1150-4: WHEN an SVG link uses xlink:href THEN its title is read as a link", () => {
  assert.deepEqual(strays(`<p>Claim.${REF}</p><svg><text>See <a xlink:href="${S}">Review lanes</a></text></svg>${NOTE}`), ['"Review lanes" in "See Review lanes"']);
});

test("AC-1150-5: WHEN an image map's <area> has an href THEN it is read as a link, its alt as the title", () => {
  assert.deepEqual(strays(`<p>Claim.${REF}</p><img usemap="#m" alt="Map"><map name="m"><area href="${S}" alt="Review lanes"></map>${NOTE}`), ['"Review lanes" in "Review lanes"']);
});

test("AC-1150-6: WHEN a <p id> follows a footnotes container that is never closed THEN notes-unrecognised is reported", () => {
  const open = NOTE.replace("</section>", "");
  const after = `<p id="end">As <a href="${S}">Review lanes</a> shows.</p>`;
  assert.ok(shown(`<p>Claim.${REF}</p>${open}\n${after}`).some(([rule, found]) => rule === "notes-unrecognised" && found === "a footnotes container that is never closed"));
  // Closed before the paragraph, the paragraph is prose and its source title is reported (main passes).
  assert.deepEqual(shown(`<p>Claim.${REF}</p>${NOTE}\n${after}`), [["source-in-prose", '"Review lanes" in "As Review lanes shows."']]);
});

test("AC-1150-7: WHEN a body link is relative and a note's source is absolute THEN the link is matched by its path", () => {
  for (const href of ["/guide/lanes", "lanes", "../guide/lanes/", "./lanes?utm_source=x"]) {
    assert.deepEqual(strays(`<p>Claim.${REF} See <a href="${href}">Review lanes</a>.</p>${NOTE}`), ['"Review lanes" in "Claim.1 See Review lanes."'], href);
  }
  for (const href of ["/guide/other", "/lanes/more", "#lanes"]) assert.deepEqual(strays(`<p>Claim.${REF} See <a href="${href}">Other</a>.</p>${NOTE}`), [], href);
});

// #1500, from PR #1483's review: an inline note amid any block's words, and one nested in another inline note.
const INLINE = (id = "a", title = "Review lanes") =>
  `<span id="fn-${id}"><a href="https://example.com/${id}">${title}</a> <a href="#fnref-${id}">back</a></span>`;

test("AC-1500-1: WHEN an inline note with a back link sits in a <div>'s running text THEN its source title is source-in-prose", () => {
  assert.deepEqual(strays(`<div>Risky changes get more review.${REF} ${INLINE()}</div>`), ['"Review lanes" in "Risky changes get more review.1"']);
  // The note before the words counts too, as in a <p>, and so does a page's bare text outside any element.
  assert.deepEqual(strays(`<div>${INLINE()} Risky changes get more review.${REF}</div>`).length, 1);
  assert.deepEqual(strays(`Risky changes get more review.${REF} ${INLINE()}`).length, 1);
  // A <div> holding only notes, and notes that are their own blocks with no container, stay notes (main passes).
  assert.deepEqual(shown(`<p>Claim.${REF}</p><div>${INLINE()}</div>`), []);
  assert.deepEqual(shown(`<p>Claim.${REF}</p><div><p id="fn-a"><a href="${S}">L</a> <a href="#fnref-a">back</a></p></div>`), []);
});

test("AC-1500-2: WHEN an inline note nested in another inline note sits in a paragraph's words THEN the inner note's source title is source-in-prose", () => {
  const ref2 = '<sup id="fnref-b"><a href="#fn-b">2</a></sup>';
  const outer = `<span id="fn-a"><a href="https://example.com/a">Outer source</a> ${INLINE("b", "Inner source")} <a href="#fnref-a">back</a></span>`;
  const found = strays(`<p>Risky changes get more review.${REF}${ref2} ${outer}</p>`);
  assert.ok(found.some((f) => f.startsWith('"Inner source" in ')), found.join("\n"));
  assert.ok(found.some((f) => f.startsWith('"Outer source" in ')), found.join("\n"));
  // The same nesting in a <div>, and on its own as the whole of a paragraph, as for one note.
  assert.ok(strays(`<div>Risky changes get more review.${REF}${ref2} ${outer}</div>`).some((f) => f.startsWith('"Inner source" in ')));
  assert.deepEqual(strays(`<p>Claim.${REF}${ref2}</p><p>${outer}</p>`), []);
});
