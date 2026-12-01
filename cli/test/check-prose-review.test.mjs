// #1112, round 2 of the review on PR #1141: text check-prose.mjs missed (quotes that only look attributed, SVG CDATA
// and split words, folded front matter, MDX strings), inputs that took time squared, the voice doc's promise about
// audience checks, and control characters in echoed text. Hidden characters are written here, never in a fixture.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkFiles } from "../../.agents/skills/writing-for-people/scripts/check-prose.mjs";
import { checksFrom } from "../../.agents/skills/writing-for-people/scripts/prose-config.mjs";
import { attributed, extractBlocks } from "../../.agents/skills/writing-for-people/scripts/prose-extract.mjs";
import { lines, only, project, REPO, run } from "./check-prose-helpers.mjs";

const terms = (r) => only(r.findings, "term").map((f) => [f.file, f.line, f.found]);

test("AC-1112-1: WHEN a quote holds a list item, ends in an option or a single-dash line, or is a GitHub alert THEN its ticket is reported", () => {
  const files = {
    "alert.md": "> [!NOTE]\n> Before you start:\n> - Open a ticket for the change.\n> - Link it in the pull request.\n",
    "option.md": "> Open a ticket first.\n> --dry-run first.\n",
    "item.md": "> Open a ticket first.\n> - A maintainer\n",
    "after.md": "> A ticket a day.\n> -- Someone\n\nOpen a ticket here.\n",
  };
  const r = run(project({ files }), Object.keys(files));
  assert.equal(r.code, 1);
  assert.deepEqual(terms(r), [["alert.md", 3, "ticket"], ["option.md", 1, "ticket"], ["item.md", 1, "ticket"], ["after.md", 4, "ticket"]]);
  for (const last of ["-- A maintainer", "\u2014Someone", "\u2013 A team, Example Org", "~ Someone", "<cite>A team</cite>"]) assert.equal(attributed(["Said here.", last]), true, last);
  for (const last of ["- A maintainer", "--dry-run", "-- Run it. Then stop", "\u2014 See: the guide"]) assert.equal(attributed(["Said here.", last]), false, last);
  assert.equal(attributed(["-- A maintainer"]), false, "an attribution needs a quoted line before it");
  assert.equal(attributed(["[!TIP]", "-- A maintainer"]), false, "a GitHub alert");
});

test("AC-1112-2: WHEN SVG text sits in CDATA or a <tspan> splits a word THEN the term is reported; separate <text> elements stay apart", () => {
  const files = {
    "c.svg": "<svg><text><![CDATA[Open a ticket & more]]></text></svg>",
    "split.svg": "<svg>\n<text>Open a <tspan>tic</tspan>ket</text>\n<text>New</text><text>ticket</text>\n</svg>\n",
  };
  const r = run(project({ files }), Object.keys(files));
  assert.equal(r.code, 1);
  assert.deepEqual(terms(r), [["c.svg", 1, "ticket"], ["split.svg", 2, "ticket"], ["split.svg", 3, "ticket"]]);
  assert.deepEqual(extractBlocks("c.svg", files["c.svg"]).map((b) => b.text), ["Open a ticket & more"]);
  assert.deepEqual(extractBlocks("s.svg", "<svg><text>New</text><text>Line</text></svg>").map((b) => b.text), ["New", "Line"]);
});

test("AC-1112-1: WHEN a front matter description is a folded > or literal | block THEN its lines are read", () => {
  const page = "---\ntitle: A page\ndescription: >\n  Open a\n  ticket here.\nsummary: |-\n  Close the tickets.\n\n  Done.\nlayout: post\n---\n\nBody text.\n";
  const r = run(project({ files: { "page.md": page } }), ["page.md"]);
  assert.deepEqual(lines(only(r.findings, "term")), [[5, "ticket"], [7, "tickets"]]);
  assert.equal(r.code, 1);
});

test("AC-1112-1: WHEN MDX holds a string literal in braces THEN it is read; any other expression stays skipped", () => {
  const page = '<Button>{"Open a ticket"}</Button>\n\nCount {ticketCount} and {\'Close the ticket\'} or {fn("ticket")}.\n';
  const r = run(project({ files: { "page.mdx": page } }), ["page.mdx"]);
  assert.deepEqual(lines(only(r.findings, "term")), [[1, "ticket"], [3, "ticket"]]);
});

const n = 40_000;
const slow = {
  "a long ! run": "a" + "!".repeat(n - 2) + "b",
  "a line of dots": ".".repeat(n - 1) + "x",
  "repeated <a": "<a ".repeat(n / 3),
  "an unclosed <!--, repeated": "<!--".repeat(n / 4),
  "repeated <figcaption>": "<figcaption>".repeat(n / 12),
  "repeated ![": "![".repeat(n / 2),
};
const checks = { ...checksFrom({}), levels: { ...checksFrom({}).levels, "no-dash": "warn", "no-banned-phrase": "warn" }, banned: ["it's worth noting"] };
for (const [name, text] of Object.entries(slow)) {
  test(`PR #1141 review 6: WHEN the input is ${name}, 40,000 characters, THEN each file kind checks in under 1 second`, () => {
    for (const file of ["x.md", "x.mdx", "x.svg"]) {
      const started = performance.now();
      checkFiles([file], checks, [{ use: "issue", avoid: ["ticket"] }], () => text);
      const ms = performance.now() - started;
      assert.ok(ms < 1000, `${file}: ${Math.round(ms)} ms`);
    }
  });
}

test("PR #1141 review 7: WHEN references/voice.md describes [checks] THEN it says the script reads only the voice-level table", () => {
  const voice = readFileSync(join(REPO, ".agents/skills/writing-for-people/references/voice.md"), "utf8");
  const row = voice.split(/\r?\n/).find((l) => l.startsWith("| `[checks]` |"));
  assert.match(row, /reads only this voice-level `\[checks\]` table/);
  assert.doesNotMatch(row, /To vary any of these for one reader/);
});

test("PR #1141 review 8: WHEN echoed text holds a control or bidi character THEN every finding shows it as a code point", () => {
  const p = project({
    terms: '[[term]]\nuse = "is\\u0007sue"\navoid = ["ticket"]\n',
    checks: "[checks]\nsentence_words = 3\n",
    files: { "a.md": "One \u202Etwo three four five.\n\nOpen a ticket.\n" },
  });
  for (const json of [true, false]) {
    const r = run(p, ["a.md"], { json });
    assert.doesNotMatch(r.out, /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/u);
    assert.match(r.out, /<U\+202E>/);
    assert.match(r.out, /<U\+0007>/);
  }
  const findings = run(p, ["a.md"]).findings;
  assert.match(only(findings, "long-sentence")[0].found, /^5 words: "One <U\+202E>two three/);
  assert.equal(only(findings, "term")[0].fix, "is<U+0007>sue");
});

// Round 3 of the review on PR #1141 (the cap round).

test("AC-1112-1: WHEN a quote's dash or tilde line starts with a lowercase word or a digit THEN it is no attribution and its ticket is reported", () => {
  const files = {
    "and.md": "> Open a ticket for every change\n> \u2014 and link it in the pull request\n",
    "tilde.md": "> Budget one ticket per task\n> ~ 5 minutes each\n",
  };
  for (const [name, text] of Object.entries(files)) {
    const r = run(project({ files: { [name]: text } }), [name]);
    assert.deepEqual(terms(r), [[name, 1, "ticket"]]);
    assert.equal(r.code, 1);
  }
  assert.equal(attributed(["Said here.", "\u2014 Ada Lovelace"]), true);
  const quoted = run(project({ files: { "q.md": "> A ticket a day.\n> \u2014 Ada Lovelace\n" } }), ["q.md"]);
  assert.deepEqual(terms(quoted), []);
  for (const last of ["\u2014 and link it", "~ 5 minutes each", "-- see the guide", "\u2014 \u00E9mile"]) assert.equal(attributed(["Said here.", last]), false, last);
  assert.equal(attributed(["Said here.", "-- One Two Three Four Five Six Seven Eight Nine"]), false, "nine words");
});

test("AC-1112-2: WHEN a <tspan> is placed with x, y or dy THEN its text starts a new line; an unplaced tspan still joins", () => {
  const wrapped = '<svg><text><tspan x="0" dy="0">Open a</tspan><tspan x="0" dy="1.2em">ticket now</tspan></text></svg>';
  const r = run(project({ files: { "w.svg": wrapped } }), ["w.svg"]);
  assert.deepEqual(terms(r), [["w.svg", 1, "ticket"]]);
  assert.equal(r.code, 1);
  assert.deepEqual(extractBlocks("w.svg", wrapped).map((b) => b.text), ["Open a ticket now"]);
  for (const placed of ['<tspan y="9">', "<tspan\n  dy='1em'>", '<TSPAN X="1">']) {
    assert.deepEqual(extractBlocks("p.svg", `<svg><text>Open a${placed}ticket</tspan></text></svg>`).map((b) => b.text.replace(/\s+/g, " ")), ["Open a ticket"], placed);
  }
  assert.deepEqual(extractBlocks("j.svg", '<svg><text>tic<tspan dx="2">ket</tspan></text></svg>').map((b) => b.text), ["ticket"]);
  assert.deepEqual(extractBlocks("t.svg", "<svg><text>Open a tic<tspan>ket</tspan></text></svg>").map((b) => b.text), ["Open a ticket"]);
});

test("PR #1141 review round 3: WHEN a heading, separator or front matter line has an 80,000-space run THEN it checks in under 1 second", () => {
  const spaces = " ".repeat(80_000);
  for (const text of [`# a${spaces}b`, `# a${spaces}#`, `a | b\n---${spaces}x`, `---\ntitle: a${spaces}b\n---\n`]) {
    const started = performance.now();
    checkFiles(["x.md"], checks, [{ use: "issue", avoid: ["ticket"] }], () => text);
    assert.ok(performance.now() - started < 1000, JSON.stringify(text.slice(0, 12)));
  }
  assert.deepEqual(extractBlocks("h.md", "# Open a ticket ##\n\n# C#\n\n#\n").map((b) => b.text), ["Open a ticket", "C#"]);
});

test("AC-1112-1: WHEN a front matter title or description wraps as a plain or quoted value THEN it is read at the right line", () => {
  const page = '---\ntitle: Open a\n  ticket today\ndescription: "Close the\n  tickets here."\nsummary:\n  One ticket.\n---\n\nBody.\n';
  const r = run(project({ files: { "page.md": page } }), ["page.md"]);
  assert.deepEqual(lines(only(r.findings, "term")), [[3, "ticket"], [5, "tickets"], [7, "ticket"]]);
  assert.equal(r.code, 1);
  const blocks = extractBlocks("page.md", page).filter((b) => b.line < 8).map((b) => [b.line, b.kind, b.text.replace(/\s+/g, " ").trim()]);
  assert.deepEqual(blocks, [[2, "heading", "Open a ticket today"], [4, "paragraph", "Close the tickets here."], [6, "paragraph", "One ticket."]]);
  assert.deepEqual(extractBlocks("q.md", "---\ntitle: 'A ticket'\n---\n").map((b) => b.text), ["A ticket"]);
});

test("AC-1112-2: WHEN a CDATA section inside <text> contains </text> THEN the element runs on and its ticket is reported", () => {
  const svg = "<svg>\n<text><![CDATA[x </text> y]]> ticket</text>\n<text>Next</text>\n</svg>\n";
  const r = run(project({ files: { "c.svg": svg } }), ["c.svg"]);
  assert.deepEqual(terms(r), [["c.svg", 2, "ticket"]]);
  assert.equal(r.code, 1);
  assert.deepEqual(extractBlocks("c.svg", svg).map((b) => b.text), ["x </text> y ticket", "Next"]);
});

test("AC-1112-1: WHEN a quote is attributed THEN its attribution line is still read, so a ticket there is reported", () => {
  const files = { "a.md": "> Do it once.\n> \u2014 Then open a ticket\n", "b.md": "> A ticket a day.\n> \u2014 Ada Lovelace\n\nNext.\n" };
  const r = run(project({ files }), ["a.md", "b.md"]);
  assert.deepEqual(terms(r), [["a.md", 2, "ticket"]]);
  assert.equal(r.code, 1);
  assert.deepEqual(extractBlocks("b.md", files["b.md"]).map((b) => [b.line, b.text]), [[2, "Ada Lovelace"], [4, "Next."]]);
});

test("AC-1112-1: WHEN an inline HTML tag splits a word or an alt value has no quotes THEN the ticket is reported", () => {
  const files = { "a.md": "Open a <b>tic</b>ket now.\n\n<img src=x.png alt=ticket>\n" };
  const r = run(project({ files }), ["a.md"]);
  assert.deepEqual(terms(r), [["a.md", 1, "ticket"], ["a.md", 3, "ticket"]]);
  assert.deepEqual(extractBlocks("b.md", "One<br>two<div>three</div>four").map((b) => b.text.replace(/\s+/g, " ")), ["One two three four"]);
});
