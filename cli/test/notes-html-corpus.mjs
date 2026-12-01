// #1152 AC-1152-2: page shapes check-prose.mjs must read exactly as main be647596 did. fixtures/notes/prose-main.json
// holds main's findings, recorded from a clean checkout of be647596 with
//   node -e "import('./cli/test/notes-html-corpus.mjs').then((m) => console.log(m.recorded('<be647596>/.agents/skills/writing-for-people/scripts/check-prose.mjs')))"
import { spawnSync } from "./child.mjs";
import { project } from "./check-prose-helpers.mjs";
import { safeEnv } from "./helpers.mjs";

const words = (tag, n) => Array.from({ length: n }, (_, i) => `${tag}${i}`).join(" ");
const long = (n) => `<p>${words("a", n)} <span id="fn-x">${words("b", n)}</span> ${words("c", n)} end.</p>`;
const NOTE = '<a href="https://e.org/x">x</a>';

export const SHAPES = {
  "nav": "<nav>Open a ticket</nav><p>Body text here.</p>",
  "nav-link": '<nav><a href="https://e.org/t">Open a ticket</a></nav>',
  "alt-in-note": `<ol><li id="fn-a">See the chart. <img alt="Open a ticket chart" src="x.png"> ${NOTE}</li></ol>`,
  "title-in-note": `<ol><li id="fn-a">See it. <a title="Open a ticket" href="https://e.org/x">x</a></li></ol>`,
  "aria-in-note": `<ol><li id="fn-a">See it. <span aria-label="Open a ticket">x</span> ${NOTE}</li></ol>`,
  "cdata-svg": "<svg><text><![CDATA[Open a ticket]]></text></svg>",
  "cdata-plain": "<p><![CDATA[Open a ticket]]></p>",
  "long-split-12": long(12),
  "long-split-9": long(9),
  "note-span-short": '<p>Short one <span id="fn-x">with a ticket</span> here.</p>',
  "template": "<template><p>Open a ticket</p></template><p>Body.</p>",
  "head-title": "<html><head><title>Open a ticket</title></head><body><p>Hi.</p></body></html>",
  "button": "<button>Open a ticket</button>",
  "label": '<label for="t">Ticket number</label><input id="t">',
  "details": "<details><summary>Open a ticket</summary><p>Then wait.</p></details>",
  "select": "<select><option>Open a ticket</option></select>",
  "noscript": "<noscript>Open a ticket to get help.</noscript>",
  "textarea": "<textarea>Open a ticket</textarea>",
  "dl": "<dl><dt>Ticket</dt><dd>A thing to do \u2014 now.</dd></dl>",
  "q": "<p>She said <q>open a ticket</q> twice.</p>",
  "code-span": "<p>Run <code>open ticket</code> now.</p>",
  "pre": "<pre>open a ticket\nand wait</pre>",
  "json-ld": '<script type="application/ld+json">{"name": "Open a ticket"}</script><p>Body.</p>',
  "style": "<style>.ticket::after { content: 'ticket'; }</style><p>Body.</p>",
  "blockquote-cite": "<blockquote><p>Open a ticket, always.</p>\n<cite>Ana Diaz</cite></blockquote>",
  "indented": "<div>\n    <p>Open a ticket here.</p>\n</div>",
  "unclosed-comment": "<!-- open\n<p>Open a ticket.</p>",
  "unclosed-script": "<script>var a = 1;\n<p>Open a ticket.</p>",
  "entities": "<p>Open&nbsp;a ticket &mdash; then wait &amp; see.</p>",
  "split-word": "<p>Open a tic<b>ket</b> now.</p>",
  "doc-footnote": '<p>Claim.<sup><a href="#n1">1</a></sup></p><aside id="n1" role="doc-footnote">Open a ticket.</aside>',
  "github": `<p>Claim.<sup><a href="#user-content-fn-1" data-footnote-ref>1</a></sup></p><section data-footnotes class="footnotes"><h2 id="footnote-label">Footnotes</h2><ol><li id="user-content-fn-1"><p>Open a ticket. ${NOTE} <a href="#user-content-fnref-1" data-footnote-backref>back</a></p></li></ol></section>`,
  "pandoc": `<p>Claim.<a href="#fn1" class="footnote-ref" id="fnref1" role="doc-noteref"><sup>1</sup></a></p><section id="footnotes" class="footnotes" role="doc-endnotes"><hr /><ol><li id="fn1"><p>Open a ticket. ${NOTE}<a href="#fnref1" role="doc-backlink">back</a></p></li></ol></section>`,
  "hugo": `<p>Claim.<sup id="fnref:1"><a href="#fn:1" class="footnote-ref" role="doc-noteref">1</a></sup></p>\n<div class="footnotes" role="doc-endnotes">\n<ol>\n<li id="fn:1">\n<p>Open a ticket. ${NOTE}</p>\n</li>\n</ol>\n</div>`,
  "markdown-it": `<p>Claim.<sup class="footnote-ref"><a href="#fn1" id="fnref1">[1]</a></sup></p><section class="footnotes"><ol class="footnotes-list"><li id="fn1" class="footnote-item"><p>Open a ticket. ${NOTE}</p></li></ol></section>`,
  "wrapper-id": `<section class="footnotes"><ol id="notes"><li id="n1">Open a ticket. ${NOTE}</li><li id="n2">We measured it.</li></ol></section>`,
  "table": "<table><tr><th>Ticket</th></tr><tr><td>Open a ticket</td></tr></table>",
  "figcaption": '<figure><img src="x.png" alt="A ticket chart"><figcaption>Open a ticket</figcaption></figure>',
  "heading": "<h1>Open a ticket</h1>\n<h2>Tickets &mdash; all of them</h2>",
  "iframe-title": '<iframe title="Open a ticket" src="x.html"></iframe>',
  "data-source": '<p>See <a data-source href="https://e.org/x">the ticket report</a>.</p>',
  "hidden-char": "<p>Open a\u200Bticket.</p>",
  "nested-divs": `${"<div>".repeat(40)}<p>Open a ticket.</p>${"</div>".repeat(40)}`,
  "fence-in-html": "<p>```</p>\n<p>Open a ticket.</p>\n<p>```</p>",
  "p-fn-intro": `<p id="fn-intro">${words("w", 40)} ticket.</p>`,
  "markdown-in-html": "<p>Open a *ticket* and [read](https://e.org/x) it.</p>",
  "many-paragraphs": Array.from({ length: 30 }, (_, i) => `<p>Line ${i} opens a ticket.</p>`).join("\n"),
};

/** check-prose.mjs --json at `script` on every shape, as <name>.html in one project whose terms avoid "ticket". */
export function proseFindings(script) {
  const p = project({ files: Object.fromEntries(Object.entries(SHAPES).map(([n, html]) => [`${n}.html`, html])) });
  const names = Object.keys(SHAPES).map((n) => `${n}.html`);
  const r = spawnSync(process.execPath, [script, "--json", ...names], { cwd: p.dir, encoding: "utf8", env: safeEnv({ HOME: p.home, USERPROFILE: p.home }) });
  const byShape = Object.fromEntries(Object.keys(SHAPES).map((n) => [n, []]));
  for (const f of JSON.parse(r.stdout)) (byShape[f.file.replace(/\.html$/, "")] ?? (byShape[f.file] = [])).push(f);
  return { code: r.status, byShape };
}

/** The findings as prose-main.json stores them: one line a shape. */
export const recorded = (script) => {
  const { code, byShape } = proseFindings(script);
  const rows = Object.entries(byShape).map(([n, f]) => `  ${JSON.stringify(n)}: ${JSON.stringify(f)}`);
  return ["{", `  "exit": ${code},`, rows.join(",\n"), "}"].join("\n");
};
