// #1115: check-svg.mjs, a fail-closed allow-list for SVG that ships in a README, post or page. Each attack from the
// issue's threat list (AC-1115-6) and from the self-attack pass is a small SVG written into a temp folder; none is
// ever opened in a browser. The good figure is fixtures/figures/good.svg.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { checkSvg, format } from "../../.agents/skills/figures/scripts/check-svg.mjs";
import { Scanner } from "../../.agents/skills/figures/scripts/svg-scan.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, ".agents/skills/figures/scripts/check-svg.mjs");
const GOOD = fileURLToPath(new URL("./fixtures/figures/good.svg", import.meta.url));

/** A valid figure around `body`, with `attrs` added to the root; line 3 is the first line of the body. */
function svg(body, attrs = "") {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" aria-labelledby="t" data-background="#ffffff"${attrs}>\n<title id="t">A figure</title>\n${body}\n</svg>\n`;
}

/** Writes the source (text or bytes) to a temp file and returns the problems as printed lines. */
function problems(source) {
  const file = join(tmp("onrails-svg-"), "fig.svg");
  writeFileSync(file, source);
  return checkSvg(file).map((p) => format("fig.svg", p));
}

/** Runs the script itself on a source. */
function run(source) {
  const dir = tmp("onrails-svg-");
  writeFileSync(join(dir, "fig.svg"), source);
  const r = spawnSync(process.execPath, [SCRIPT, "fig.svg"], { cwd: dir, encoding: "utf8", env: safeEnv() });
  return { code: r.status, lines: r.stdout.split("\n").filter(Boolean), err: r.stderr };
}

const refused = (source, pattern, label = String(pattern)) => {
  const found = problems(source);
  assert.ok(found.length > 0, `${label}: refused`);
  assert.ok(found.some((l) => pattern.test(l)), `${label}: ${found.join(" / ")}`);
};

test("AC-1115-5: WHEN an SVG holds only the allowed elements, a title and desc named by ARIA, and unique IDs THEN it exits 0", () => {
  const r = spawnSync(process.execPath, [SCRIPT, GOOD], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout, "");
  const text = readFileSync(GOOD, "utf8");
  for (const name of ["svg", "title", "desc", "g", "rect", "line", "polyline", "polygon", "circle", "path", "text"]) assert.match(text, new RegExp(`<${name}[ >]`), name);
});

test("AC-1115-6: WHEN an SVG holds script, foreignObject, image, use, style, animate, set or a nested svg THEN it exits 1 naming the element and line", () => {
  const cases = {
    script: "<script>alert(1)</script>",
    foreignObject: '<foreignObject x="0" y="0" width="10" height="10"></foreignObject>',
    image: '<image x="0" y="0" width="10" height="10"/>',
    use: '<use x="0" y="0"/>',
    style: "<style>text { fill: red }</style>",
    animate: '<animate attributeName="x" to="5"/>',
    set: '<set attributeName="x" to="5"/>',
  };
  for (const [name, body] of Object.entries(cases)) {
    const r = run(svg(body));
    assert.equal(r.code, 1, name);
    assert.ok(r.lines.includes(`fig.svg:3 ${name}: element not allowed (${{ script: "it runs code", foreignObject: "it embeds HTML", image: "it loads a file or URL", use: "it copies content from a link", style: "a stylesheet can load URLs and hide text", animate: "animation", set: "animation" }[name]})`), `${name}: ${r.lines}`);
  }
  refused(svg('<svg viewBox="0 0 1 1"></svg>'), /^fig\.svg:3 svg: a nested <svg> is not allowed$/, "nested svg");
});

test("AC-1115-6: WHEN use points outside the file THEN it exits 1, and so does use inside it", () => {
  refused(svg('<use href="https://example.com/a.svg#x"/>'), /^fig\.svg:3 use: element not allowed/, "use to a URL");
  refused(svg('<use href="data:image/svg+xml;base64,PHN2Zz4="/>'), /^fig\.svg:3 use: element not allowed \(it copies content from a link\)$/, "use to data:");
  refused(svg('<rect id="x" width="1" height="1"/>\n<use href="#x"/>'), /^fig\.svg:4 use: element not allowed/, "use to #x");
});

test("AC-1115-6: WHEN any on* attribute, href or xlink:href is present THEN it exits 1 naming the attribute and line", () => {
  refused(svg('<rect width="1" height="1"\n  onclick="alert(1)"/>'), /^fig\.svg:4 rect: attribute "onclick" not allowed \(an event handler runs code\)$/, "onclick");
  refused(svg("", ' onload="alert(1)"'), /^fig\.svg:1 svg: attribute "onload" not allowed \(an event handler runs code\)$/, "onload on the root");
  refused(svg('<g href="https://example.com/"></g>'), /^fig\.svg:3 g: attribute "href" not allowed \(a link/, "href");
  refused(svg('<g xlink:href="https://example.com/"></g>'), /^fig\.svg:3 g: attribute "xlink:href" not allowed \(a link/, "xlink:href");
});

test("AC-1115-6: WHEN the SVG has a DOCTYPE or an external entity THEN it exits 1 naming it, and nothing is fetched", () => {
  const doctype = '<?xml version="1.0"?>\n<!DOCTYPE svg [\n<!ENTITY x SYSTEM "https://example.com/x">\n]>\n' + svg("<text x=\"1\" y=\"9\">&x;</text>");
  assert.deepEqual(problems(doctype), ["fig.svg:2 a DOCTYPE (it can declare entities that read files or URLs) is not allowed"]);
  refused('<!ENTITY x SYSTEM "file:///etc/passwd">\n' + svg(""), /^fig\.svg:1 an entity declaration is not allowed$/, "entity declaration");
  refused(svg('<text x="1" y="9">&xxe;</text>'), /^fig\.svg:3 text: "&xxe;" is not an XML character reference/, "an undeclared entity");
});

test("AC-1115-7: WHEN an element or attribute isn't on the allowed list THEN it is refused", () => {
  for (const name of ["a", "defs", "marker", "pattern", "filter", "mask", "clipPath", "tspan", "switch", "symbol", "iframe", "video", "linearGradient"]) {
    refused(svg(`<${name}></${name}>`), new RegExp(`^fig\\.svg:3 ${name}: element not allowed`), name);
  }
  for (const attr of ["style", "transform", "class", "opacity", "filter", "mask", "clip-path", "marker-end", "xml:base", "xmlns:xlink", "data-x", "fill-opacity", "requiredExtensions"]) {
    refused(svg(`<rect width="1" height="1" ${attr}="x"/>`), new RegExp(`^fig\\.svg:3 rect: attribute "${attr}" not allowed`), attr);
  }
});

test("AC-1115-7: WHEN an allowed attribute's value isn't of its form THEN it is refused", () => {
  refused(svg('<rect width="1" height="1" fill="url(#g)"/>'), /rect: fill must be a #rgb or #rrggbb colour, or none/, "fill url()");
  refused(svg('<rect width="1" height="1" fill="red"/>'), /rect: fill must be/, "named colour");
  refused(svg('<rect width="calc(1px)" height="1"/>'), /rect: width must be a number/, "calc()");
  refused(svg('<text x="1" y="9" font-family="a;b">x</text>'), /text: font-family must be font names/, "font-family");
  refused(svg('<rect width="1" height="1" id="1bad"/>'), /rect: id must be a letter/, "id");
});

test("AC-1115-8: WHEN the file is over 128 KiB THEN it exits 1 naming the size", () => {
  const big = svg(`<desc>${"a".repeat(128 * 1024)}</desc>`);
  assert.deepEqual(problems(big), [`fig.svg ${Buffer.byteLength(big)} bytes, over the 128 KiB (131072-byte) limit`]);
});

test("AC-1115-8: WHEN there are duplicate IDs, no title, or a shape outside the viewBox THEN it exits 1 naming the problem", () => {
  assert.deepEqual(problems(svg('<rect id="a" width="1" height="1"/>\n<circle id="a" cx="5" cy="5" r="1"/>')), ['fig.svg:4 circle: duplicate ID "a", first on line 3']);
  const untitled = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">\n<rect width="1" height="1"/>\n</svg>\n';
  assert.deepEqual(problems(untitled), ["fig.svg:1 svg: no <title>; add one as a child of <svg>, with an id the svg names in aria-labelledby"]);
  const outside = {
    rect: '<rect x="90" y="0" width="20" height="10"/>',
    circle: '<circle cx="5" cy="5" r="6"/>',
    line: '<line x1="0" y1="0" x2="100" y2="101"/>',
    polyline: '<polyline points="0,0 50,50 -1,3"/>',
    polygon: '<polygon points="0,0 50,50 120,3"/>',
    path: '<path d="M 10 10 l 95 0"/>',
    text: '<text x="50" y="120">Off the edge</text>',
  };
  for (const [name, body] of Object.entries(outside)) refused(svg(body), new RegExp(`^fig\\.svg:3 ${name}: the shape reaches .*outside the viewBox 0 0 100 100$`), name);
  refused(svg('<rect x="0" y="0" width="100" height="100" stroke="#000000" stroke-width="2"/>'), /rect: the shape reaches/, "stroke over the edge");
  assert.deepEqual(problems(svg('<rect x="1" y="1" width="98" height="98" stroke="#000000" stroke-width="2"/>')), [], "stroke just inside");
});

test("AC-1115-9: WHEN text fill against its declared background is below 4.5:1 THEN it exits 1 with both colours and the ratio", () => {
  // Known pairs: #777777 on white is 4.478:1 (shown rounded down, so a failing ratio never prints as 4.50), #767676 on
  // white is 4.54:1, #595959 on #e0e0e0 is 5.31:1 and #ffff00 on white is 1.07:1.
  assert.deepEqual(problems(svg('<text x="1" y="9" fill="#777777">Grey</text>')), ["fig.svg:3 text: fill #777777 on background #ffffff is 4.47:1, below 4.5:1"]);
  assert.deepEqual(problems(svg('<text x="1" y="9" fill="#767676">Grey</text>')), []);
  assert.deepEqual(problems(svg('<g data-background="#e0e0e0" fill="#595959"><text x="1" y="9">On grey</text></g>')), []);
  assert.deepEqual(problems(svg('<text x="1" y="9" fill="#ffff00">Yellow</text>')), ["fig.svg:3 text: fill #ffff00 on background #ffffff is 1.07:1, below 4.5:1"]);
  const undeclared = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" aria-labelledby="t">\n<title id="t">T</title>\n<text x="1" y="9">x</text>\n</svg>';
  assert.deepEqual(problems(undeclared), ["fig.svg:3 text: no declared background; set data-background on the svg, a g or the text"]);
});

test("AC-1115-6: self-attack: case, namespace, entity, CDATA and comment tricks are refused", () => {
  const svgNs = 'xmlns:svg="http://www.w3.org/2000/svg"';
  const attacks = [
    ["upper-case element", svg("<SCRIPT>alert(1)</SCRIPT>"), /SCRIPT: element not allowed/],
    ["mixed-case handler", svg('<rect width="1" height="1" onLoad="alert(1)"/>'), /attribute "onLoad" not allowed \(an event handler/],
    ["prefixed element", svg("<svg:script>alert(1)</svg:script>", ` ${svgNs}`), /svg:script: element not allowed \(a namespaced element\)/],
    ["namespace declaration", svg("", ` ${svgNs}`), /attribute "xmlns:svg" not allowed \(a namespace/],
    ["numeric reference in a value", svg('<rect width="1" height="1" fill="&#x6A;avascript:alert(1)"/>'), /rect: fill must be/],
    ["numeric reference to a control character", svg('<text x="1" y="9">&#0;</text>'), /"&#0;" is not an XML character reference/],
    ["HTML-only entity", svg('<text x="1" y="9">a&nbsp;b</text>'), /"&nbsp;" is not an XML character reference/],
    ["CDATA hiding a tag", svg('<text x="1" y="9"><![CDATA[<script>alert(1)</script>]]></text>'), /a CDATA section is not allowed/],
    ["comment hiding a tag", svg("<!-- <script>alert(1)</script> -->"), /a comment is not allowed/],
    ["comment that HTML ends early", svg("<!-- --!><script>alert(1)</script> -->"), /a comment is not allowed/],
    ["DOCTYPE inside a comment", "<!-- <!DOCTYPE svg [<!ENTITY x SYSTEM 'file:///etc/passwd'>]> -->\n" + svg(""), /a comment is not allowed/],
    ["stylesheet instruction", '<?xml-stylesheet href="https://example.com/x.css"?>\n' + svg(""), /a processing instruction/],
    ["UTF-16 declaration", '<?xml version="1.0" encoding="UTF-16"?>\n' + svg(""), /a processing instruction/],
    ["style with url()", svg('<rect width="1" height="1" style="fill:url(https://example.com/x)"/>'), /attribute "style" not allowed \(inline style can load URLs\)/],
    ["xml:base", svg('<g xml:base="https://example.com/"></g>'), /attribute "xml:base" not allowed \(a namespace or xml: attribute\)/],
    ["value holding >", svg('<rect width="1" height="1" id="a>b"/>'), /rect: id must be/],
    ["value holding <", svg('<rect width="1" height="1" fill="<script>"/>'), /attribute "fill" has a "<" in its value/],
    ["value holding a newline", svg('<rect width="1" height="1" fill="#000\n000"/>'), /rect: fill must be/],
    ["unquoted handler", svg("<rect width=1 onload=alert(1)/>"), /attribute "width" has an unquoted value/],
    ["repeated attribute", svg('<rect width="1" height="1" fill="#000000" fill="url(#x)"/>'), /attribute "fill" appears twice/],
    ["tag glued to its next part", svg("<script/xss>alert(1)</script>"), /needs a space before each attribute/],
    ["a second root", svg("") + "<script>alert(1)</script>", /more than one root element/],
    ["text after the root", svg("") + "javascript:alert(1)", /text outside the <svg> element/],
    ["element inside title", svg("").replace("A figure", "<image/>"), /title: <image> inside <title>; it holds text only/],
    ["mismatched end tag", svg("<g></G>"), /<\/G> closes <g> from line 3/],
    ["path data with a word", svg('<path d="M 1 1 javascript"/>'), /path command "j" is not supported/],
    ["arc in a path", svg('<path d="M 1 1 A 5 5 0 0 1 9 9"/>'), /path command "A" is not supported; draw arcs/],
  ];
  for (const [label, source, pattern] of attacks) refused(source, pattern, label);
});

test("AC-1115-6: self-attack: a byte-order mark, UTF-16, a NUL byte, bad UTF-8 and control characters are refused", () => {
  const plain = svg("");
  assert.deepEqual(problems(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(plain)])), ["fig.svg starts with a byte-order mark; save it as UTF-8 without one"]);
  assert.deepEqual(problems(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(plain, "utf16le")])), ["fig.svg UTF-16 or a NUL byte; save the file as UTF-8"]);
  assert.deepEqual(problems(Buffer.from(plain, "utf16le")), ["fig.svg UTF-16 or a NUL byte; save the file as UTF-8"]);
  assert.deepEqual(problems(Buffer.concat([Buffer.from(plain), Buffer.from([0xc3, 0x28])])), ["fig.svg not valid UTF-8"]);
  assert.deepEqual(problems(svg('<text x="1" y="9">a\u0007b</text>')), ["fig.svg a control character on line 3"]);
});

test("AC-1115-6: WHEN a problem echoes a value with bidi or control characters THEN they print as code points", () => {
  assert.deepEqual(problems(svg('<text x="1" y="9">&a‮b;</text>')), ['fig.svg:3 text: "&a<U+202E>b;" is not an XML character reference; write the character itself']);
});

/** Checks a source just under the size limit and returns how long it took, in milliseconds. */
function timed(body) {
  const source = svg(body);
  assert.ok(Buffer.byteLength(source) <= 128 * 1024, `the input is ${Buffer.byteLength(source)} bytes`);
  const file = join(tmp("onrails-svg-"), "fig.svg");
  writeFileSync(file, source);
  const start = performance.now();
  const found = checkSvg(file);
  return { ms: performance.now() - start, found };
}

test("AC-1115-8: WHEN a 128 KiB input has deep or many tags, long values, many entities or unclosed tags THEN each check takes under 1 second", () => {
  const fill = 128 * 1024 - 400;
  const inputs = {
    "nested tags": "<g>".repeat(fill / 3),
    "many balanced tags": "<g></g>".repeat(fill / 7),
    "long attribute value": `<rect width="1" height="1" fill="${"a".repeat(fill)}"/>`,
    "long number": `<rect width="${"1".repeat(fill)}x" height="1"/>`,
    "long path": `<path d="M 0 0${" L 1 1".repeat(fill / 6)}"/>`,
    "long point list": `<polyline points="${"1,1 ".repeat(fill / 4)}"/>`,
    "many entities": `<text x="1" y="9">${"&amp;".repeat(fill / 5)}</text>`,
    "many bare ampersands": `<text x="1" y="9">${"&".repeat(fill)}</text>`,
    "many half references": `<text x="1" y="9">${"&#x".repeat(fill / 3)}</text>`,
    "unclosed value": `<rect fill="${"a".repeat(fill)}`,
    "unclosed tags": "<rect".repeat(fill / 5),
    "many attributes": `<g${Array.from({ length: fill / 12 }, (_, i) => ` a${i}="1"`).join("").slice(0, fill)}></g>`,
    "many less-than signs": "<".repeat(fill),
    "long whitespace": `<rect${" ".repeat(fill)}width="1" height="1"/>`,
  };
  for (const [label, body] of Object.entries(inputs)) {
    const { ms, found } = timed(body);
    assert.ok(ms < 1000, `${label}: ${ms.toFixed(0)} ms`);
    const valid = ["many balanced tags", "long path", "long point list", "many entities", "long whitespace"].includes(label);
    assert.ok(found.length <= 101, `${label}: ${found.length} problems, at most 100 and a line that says so`);
    assert.equal(found.length > 0, !valid, `${label}: ${valid ? "passes" : "refused"}`);
  }
});

// Round 2 of review on PR #1149: each fix below has its own test.

test("AC-1115-8: WHEN a shape's length has px or a junk unit THEN it is parsed once for every element, and a NaN refuses the file", () => {
  refused(svg('<rect x="0" y="0" width="5000px" height="5000px" fill="#ff0000"/>'), /^fig\.svg:3 rect: the shape reaches \(5000, 5000\), outside the viewBox/, "5000px");
  refused(svg('<rect x="50" y="50" width="-60px" height="1"/>'), /^fig\.svg:3 rect: a negative width or height$/, "-60px");
  const junk = problems(svg('<rect x="0" y="0" width="5em" height="1"/>'));
  assert.ok(junk.includes("fig.svg:3 rect: width must be a number, with px or no unit"), junk.join(" / "));
  assert.ok(junk.includes("fig.svg:3 rect: a length that isn't a number"), junk.join(" / "));
  refused(svg('<line x1="1" y1="1" x2="9" y2="9" stroke="#000000" stroke-width="2em"/>'), /^fig\.svg:3 line: a stroke-width that isn't a number of 0 or more$/, "stroke-width 2em");
  // A negative width would shrink the margin and let the miter tip past the edge.
  const negative = problems(svg('<polyline points="1,1 50,50 99,1" fill="none" stroke="#000000" stroke-width="-8"/>'));
  assert.ok(negative.includes("fig.svg:3 polyline: stroke-width must be 0 or more"), negative.join(" / "));
  assert.ok(negative.includes("fig.svg:3 polyline: a stroke-width that isn't a number of 0 or more"), negative.join(" / "));
  assert.deepEqual(problems(svg('<rect x="10px" y="10" width="20px" height="20" stroke="#000000" stroke-width="2px"/>', ' width="100px" height="100"')), []);
});

test("AC-1115-8: WHEN an S or T path bends outside the viewBox through a reflected control point THEN it exits 1", () => {
  for (const d of ["M 50 50 C 50 50 50 95 50 10 S 50 10 50 10", "M 50 50 Q 50 95 50 10 T 50 10", "M 50 50 c 0 0 0 45 0 -40 s 0 0 0 0", "M 50 50 q 0 45 0 -40 t 0 0"]) {
    const r = run(svg(`<path d="${d}"/>`));
    assert.equal(r.code, 1, d);
    assert.match(r.lines.join("\n"), /^fig\.svg:3 path: the shape reaches \(50, -\d+\), outside the viewBox 0 0 100 100$/m, d);
  }
  assert.deepEqual(problems(svg('<path d="M 10 50 C 10 20 40 20 40 50 S 70 80 70 50 Q 80 40 90 50 T 95 50"/>')), [], "S and T inside the box");
});

test("AC-1115-6: WHEN text outside the root repeats and the scan then stops THEN the output still stops after 100 problems", () => {
  const source = svg("") + "x<g/>".repeat(24900) + "<g";
  assert.ok(Buffer.byteLength(source) <= 128 * 1024);
  const r = run(source);
  assert.equal(r.code, 1);
  assert.ok(r.lines.length <= 101, `${r.lines.length} lines`);
  assert.match(r.lines.at(-1), /100 problems; fix these first/);
});

test("AC-1115-7: WHEN an element or attribute is named like an Object property THEN it gets the plain not-allowed reason", () => {
  assert.deepEqual(problems(svg("<constructor/>")), ["fig.svg:3 constructor: element not allowed (not on the allowed list)"]);
  refused(svg("<__proto__/>"), /^fig\.svg:3 __proto__: element not allowed \(not on the allowed list\)$/, "__proto__");
  refused(svg('<rect width="1" height="1" constructor="x"/>'), /^fig\.svg:3 rect: attribute "constructor" not allowed \(not on the allowed list\)$/, "attribute");
  refused(svg('<rect width="1" height="1" __proto__="x"/>'), /^fig\.svg:3 rect: attribute "__proto__" not allowed/, "__proto__ attribute");
});

test("AC-1115-8: WHEN a miter join or a square cap reaches past the viewBox THEN it exits 1; a round join or cap inside it passes", () => {
  refused(svg('<polyline points="25,90 50,5 75,90" fill="none" stroke="#000000" stroke-width="8"/>'), /^fig\.svg:3 polyline: the shape reaches/, "miter");
  assert.deepEqual(problems(svg('<polyline points="25,90 50,5 75,90" fill="none" stroke="#000000" stroke-width="8" stroke-linejoin="round"/>')), [], "round join");
  refused(svg('<line x1="10" y1="10" x2="95" y2="95" stroke="#000000" stroke-width="8" stroke-linecap="square"/>'), /^fig\.svg:3 line: the shape reaches/, "square cap");
  assert.deepEqual(problems(svg('<line x1="10" y1="10" x2="95" y2="95" stroke="#000000" stroke-width="8" stroke-linecap="round"/>')), [], "round cap");
  refused(svg('<g stroke-linecap="square" stroke="#000000" stroke-width="8"><line x1="10" y1="10" x2="95" y2="95"/></g>'), /line: the shape reaches/, "inherited cap");
});

test("AC-1115-9: WHEN text has a stroke THEN the stroke is held to 4.5:1 against the background too", () => {
  assert.deepEqual(problems(svg('<text x="1" y="9" fill="#000000" stroke="#ffffff" stroke-width="20">a</text>')), ["fig.svg:3 text: stroke #ffffff on background #ffffff is 1.00:1, below 4.5:1"]);
  assert.deepEqual(problems(svg('<g stroke="#777777"><text x="1" y="9">a</text></g>')), ["fig.svg:3 text: stroke #777777 on background #ffffff is 4.47:1, below 4.5:1"]);
  assert.deepEqual(problems(svg('<text x="1" y="9" stroke="#000000" stroke-width="1">a</text>')), []);
});

test("AC-1115-7: WHEN the scanner reads an attribute THEN it keeps only its name, value and line", () => {
  const scanner = new Scanner('<svg viewBox="0 0 1 1" id="a&amp;b"/>');
  const [root] = scanner.scan();
  assert.deepEqual(root.attrs.map((a) => Object.keys(a).sort()), [["line", "name", "value"], ["line", "name", "value"]]);
  assert.equal(root.attrs[1].value, "a&b");
});
