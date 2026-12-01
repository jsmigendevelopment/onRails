// #1112: writing-for-people's check-prose.mjs checks the text a reader sees (Markdown, MDX and SVG figures) for
// hidden characters, dashes, banned phrases, project terms, long sentences and reading grade. Levels come from the
// resolved voice's [checks], the term list from docs/terms.toml. Every home and project here is a temp folder;
// hidden characters and dashes are written by the tests, so the fixtures stay plain ASCII.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_LEVELS, loadChecks, loadTerms } from "../../.agents/skills/writing-for-people/scripts/prose-config.mjs";
import { extractBlocks } from "../../.agents/skills/writing-for-people/scripts/prose-extract.mjs";
import { grade } from "../../.agents/skills/writing-for-people/scripts/prose-rules.mjs";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, ".agents/skills/writing-for-people/scripts/check-prose.mjs");
const FIXTURES = fileURLToPath(new URL("./fixtures/prose/", import.meta.url));
const fixture = (name) => readFileSync(join(FIXTURES, name), "utf8");

/**
 * A temp project with docs/ and a temp home. `terms`: the docs/terms.toml text (the fixture's by default, none when
 * null). `checks`: a [checks] table for a voice "test" the project picks; none leaves the project on neutral.
 * `files`: { name: text } written into the project.
 */
function project({ terms = fixture("terms.toml"), checks = null, files = {} } = {}) {
  const dir = tmp("onrails-prose-");
  const home = tmp("onrails-home-");
  mkdirSync(join(dir, "docs"));
  if (terms !== null) put(dir, "docs/terms.toml", terms);
  if (checks !== null) {
    put(home, ".onrails/voices/test.toml", `[voice]\nid = "test"\n\n${checks}`);
    put(dir, "docs/profile.toml", '[writing]\ndefault_voice = "test"\n');
  }
  for (const [name, text] of Object.entries(files)) put(dir, name, text);
  return { dir, home };
}

/** Runs the script in the project with its home; with --json the findings are parsed. */
function run(p, args, { json = true } = {}) {
  const r = spawnSync(process.execPath, [SCRIPT, ...(json ? ["--json"] : []), ...args], { cwd: p.dir, encoding: "utf8", env: safeEnv({ HOME: p.home, USERPROFILE: p.home }) });
  return { code: r.status, out: r.stdout, err: r.stderr, findings: json && r.status !== 2 ? JSON.parse(r.stdout) : null };
}

const only = (findings, rule) => findings.filter((f) => f.rule === rule);
const lines = (findings) => findings.map((f) => [f.line, f.found]);

test("AC-1112-1: WHEN terms.toml prefers issue over ticket and a title, paragraph, item, cell, alt or caption says ticket or Tickets THEN each is reported and it exits 1", () => {
  const p = project({ files: { "page.md": fixture("term-blocks.md"), "figure.mdx": fixture("figure.mdx") } });
  const r = run(p, ["page.md", "figure.mdx"]);
  assert.equal(r.code, 1);
  const terms = only(r.findings, "term");
  assert.deepEqual(terms.filter((f) => f.file === "page.md").map((f) => [f.line, f.found, f.fix]), [
    [2, "ticket", "issue"], [5, "tickets", "issue"], [7, "ticket", "issue"], [9, "ticket", "issue"],
    [13, "ticket", "issue"], [15, "ticket", "issue"], [19, "ticket", "issue"],
  ]);
  assert.deepEqual(lines(terms.filter((f) => f.file === "figure.mdx")), [[3, "ticket"], [3, "tickets"]]);
  assert.ok(terms.every((f) => f.level === "block"));
  const kinds = new Set(extractBlocks("page.md", fixture("term-blocks.md")).map((b) => b.kind));
  for (const kind of ["heading", "paragraph", "item", "cell", "alt", "caption"]) assert.ok(kinds.has(kind), `a ${kind} block`);
  const text = run(p, ["page.md"], { json: false });
  assert.equal(text.code, 1);
  assert.match(text.out, /^page\.md:7 term: "ticket" -> "issue"$/m);
});

test("AC-1112-2: WHEN an SVG's <text>, <title> or <desc> says ticket THEN the file, line and preferred form are reported", () => {
  const p = project({ files: { "figure.svg": fixture("figure.svg") } });
  const r = run(p, ["figure.svg"]);
  assert.equal(r.code, 1);
  assert.deepEqual(only(r.findings, "term").map((f) => [f.file, f.line, f.found, f.fix]), [
    ["figure.svg", 2, "ticket", "issue"], ["figure.svg", 3, "ticket", "issue"], ["figure.svg", 4, "ticket", "issue"], ["figure.svg", 6, "tickets", "issue"],
  ]);
  assert.ok(extractBlocks("figure.svg", fixture("figure.svg")).every((b) => b.kind === "svg-label"));
});

test("AC-1112-3: WHEN ticket is only in a URL, link destination, inline code, fence, identifier or attributed quote THEN no term finding", () => {
  const attributed = "> A ticket a day.\n> \u2014 Someone\n\n> Each ticket counts.\n> <cite>A team</cite>\n";
  const p = project({ files: { "excluded.md": fixture("excluded.md"), "quote.md": attributed } });
  const r = run(p, ["excluded.md", "quote.md"]);
  assert.deepEqual(only(r.findings, "term"), []);
  assert.equal(r.code, 0);
  // The same words outside those places are found, so the fixture really holds them.
  const control = project({ files: { "plain.md": "Every ticket is a promise.\n\nClose the ticket, she said.\n" } });
  assert.equal(only(run(control, ["plain.md"]).findings, "term").length, 2);
});

test("AC-1112-4: WHEN it's worth noting is banned THEN a curly, capitalised, double-spaced form matches; delve never matches delved", () => {
  const checks = '[checks]\nbanned_phrases = ["it\'s worth noting", "delve"]\n\n[checks.levels]\nno-banned-phrase = "block"\n';
  const p = project({ checks, files: { "post.md": "It\u2019s  worth noting that we delved into the logs.\n\nWe delve into it.\n" } });
  const r = run(p, ["post.md"]);
  assert.deepEqual(only(r.findings, "no-banned-phrase").map((f) => [f.line, f.found, f.level]), [[1, "it's worth noting", "block"], [3, "delve", "block"]]);
  assert.ok(only(r.findings, "no-banned-phrase").every((f) => /house rule/.test(f.fix) && !/\bAI\b/.test(f.fix)));
  assert.equal(r.code, 1);
});

test("AC-1112-5: WHEN a zero-width space or a bidi control appears, in a fence too THEN no-invisible blocks with the line and code point only", () => {
  const text = "Plain words with a hidden\u200Bspace.\n\n```js\nconst secretCode = 1; \u202E\n```\n";
  const p = project({ files: { "hidden.md": text } });
  const r = run(p, ["hidden.md"]);
  assert.equal(r.code, 1);
  assert.deepEqual(only(r.findings, "no-invisible").map((f) => [f.line, f.found, f.level]), [
    [1, "U+200B ZERO WIDTH SPACE", "block"], [4, "U+202E RIGHT-TO-LEFT OVERRIDE", "block"],
  ]);
  const shown = run(p, ["hidden.md"], { json: false });
  assert.doesNotMatch(shown.out + r.out, /secretCode|Plain words|space./);
});

test("AC-1112-6: WHEN the dash rule blocks THEN each em and en dash in prose is reported, never a hyphen or a dash in code", () => {
  const text = "One idea\u2014then another.\n\nPages 3\u20135 hold it.\n\nA well-known fact.\n\nUse `a\u2014b` here.\n\n```\nx \u2013 y\n```\n";
  const p = project({ checks: '[checks]\n\n[checks.levels]\nno-dash = "block"\n', files: { "dash.md": text } });
  const r = run(p, ["dash.md"]);
  assert.deepEqual(lines(only(r.findings, "no-dash")), [[1, "em dash (U+2014)"], [3, "en dash (U+2013)"]]);
  assert.equal(r.code, 1);
});

test("AC-1112-7: WHEN a sentence has 16 words and sentence_words = 15 THEN long-sentence warns and exits 0; 15 words, no finding", () => {
  const p = project({ checks: '[checks]\nsentence_words = 15\n\n[checks.levels]\nreading-grade = "off"\n', files: { "s.md": fixture("sentences.md") } });
  const r = run(p, ["s.md"]);
  assert.equal(r.code, 0);
  assert.deepEqual(only(r.findings, "long-sentence").map((f) => [f.line, f.level, f.found.split(":")[0]]), [[1, "warn", "16 words"]]);
});

test("AC-1112-8: WHEN grade_max = 8 THEN paragraphs below, at and above give no finding, none and one with the unrounded score; block exits 1", () => {
  // Hand counts: 30 words, 2 sentences, 36 syllables; 68, 3, 85; 40, 2, 60.
  const paragraphs = fixture("grade.md").replace(/\r\n/g, "\n").trim().split("\n\n");
  assert.deepEqual(paragraphs.map((t) => grade(t).score), [4.42, 8, 9.91]);
  const warn = project({ checks: '[checks]\ngrade_max = 8\n\n[checks.levels]\nreading-grade = "warn"\nlong-sentence = "off"\n', files: { "g.md": fixture("grade.md") } });
  const r = run(warn, ["g.md"]);
  assert.equal(r.code, 0);
  assert.deepEqual(only(r.findings, "reading-grade").map((f) => [f.line, f.level, f.found]), [[5, "warn", "grade 9.91 (cap 8)"]]);
  const block = project({ checks: '[checks]\ngrade_max = 8\n\n[checks.levels]\nreading-grade = "block"\nlong-sentence = "off"\n', files: { "g.md": fixture("grade.md") } });
  const b = run(block, ["g.md"]);
  assert.equal(b.code, 1);
  assert.deepEqual(only(b.findings, "reading-grade").map((f) => [f.line, f.level]), [[5, "block"]]);
});

test("AC-1112-9: WHEN the voice is neutral THEN the default levels apply; a voice's [checks.levels] overrides each; an unknown rule or level exits 2", () => {
  const neutral = { "no-invisible": "block", term: "block", "long-sentence": "warn", "reading-grade": "warn", "no-dash": "off", "no-banned-phrase": "off" };
  assert.deepEqual(DEFAULT_LEVELS, neutral);
  const levels = (p) => loadChecks(p.dir, safeEnv({ HOME: p.home, USERPROFILE: p.home })).levels;
  assert.deepEqual(levels(project()), neutral);
  const dashed = run(project({ files: { "d.md": "One idea\u2014then another.\n" } }), ["d.md"]);
  assert.deepEqual(only(dashed.findings, "no-dash"), []);
  const flipped = { "no-invisible": "warn", term: "off", "long-sentence": "block", "reading-grade": "block", "no-dash": "warn", "no-banned-phrase": "block" };
  const table = Object.entries(flipped).map(([k, v]) => `${k} = "${v}"`).join("\n");
  assert.deepEqual(levels(project({ checks: `[checks]\n\n[checks.levels]\n${table}\n` })), flipped);
  for (const [bad, said] of [['no-ticket = "block"', /unknown rule "no-ticket"/], ['term = "loud"', /term = "loud" is not one of block, warn, off/]]) {
    const r = run(project({ checks: `[checks]\n\n[checks.levels]\n${bad}\n`, files: { "a.md": "Fine.\n" } }), ["a.md"]);
    assert.equal(r.code, 2);
    assert.match(r.err, said);
  }
});

test("AC-1112-10: WHEN docs/terms.toml is missing THEN term reports incomplete once and the rest run; WHEN malformed THEN exit 2 naming it", () => {
  const files = { "a.md": "A hidden\u200Bmark.\n", "b.md": "Open a ticket.\n" };
  const r = run(project({ terms: null, files }), ["a.md", "b.md"]);
  const incomplete = r.findings.filter((f) => f.level === "incomplete");
  assert.deepEqual(incomplete.map((f) => [f.rule, f.found]), [["term", "no term list"]]);
  assert.equal(only(r.findings, "no-invisible").length, 1);
  assert.match(run(project({ terms: null, files }), ["b.md"], { json: false }).out, /term: incomplete: no term list/);
  for (const bad of ['[[term]]\nuse = "issue"\navoid = ["ticket"\n', '[[term]]\nuse = "issue"\n']) {
    const m = run(project({ terms: bad, files }), ["b.md"]);
    assert.equal(m.code, 2);
    assert.match(m.err, /docs\/terms\.toml/);
  }
});

test("AC-1112-11: WHEN --json is passed THEN findings print as an array of { file, line, rule, level, found, fix }", () => {
  const r = run(project({ files: { "a.md": "Open a ticket.\n" } }), ["a.md"]);
  assert.ok(Array.isArray(r.findings) && r.findings.length > 0);
  for (const f of r.findings) assert.deepEqual(Object.keys(f), ["file", "line", "rule", "level", "found", "fix"]);
  assert.deepEqual(r.findings[0], { file: "a.md", line: 1, rule: "term", level: "block", found: "ticket", fix: "issue" });
});

test("AC-1112-12: WHEN the kit's own docs/terms.toml is read THEN it prefers issue over ticket, and README.md and guide/*.md have no term block", () => {
  const terms = loadTerms(join(REPO, "docs", "terms.toml"));
  const issue = terms.find((t) => t.use === "issue");
  assert.ok(issue && issue.avoid.includes("ticket") && issue.avoid.includes("tickets"));
  const guides = readdirSync(join(REPO, "guide")).filter((f) => f.endsWith(".md")).map((f) => `guide/${f}`);
  const r = run({ dir: REPO, home: tmp("onrails-home-") }, ["README.md", ...guides]);
  assert.notEqual(r.code, 2, r.err);
  assert.deepEqual(r.findings.filter((f) => f.rule === "term" && f.level === "block"), []);
});

test("AC-1112-13: WHEN step 5 and the voice brief are read THEN the brief points to docs/terms.toml and step 5 runs the script on the final text and figures", () => {
  const skill = readFileSync(join(REPO, ".agents/skills/writing-for-people/SKILL.md"), "utf8").replace(/\r\n/g, "\n");
  const step = (n) => skill.split(/^(?=\d+\. )/m).find((s) => s.startsWith(`${n}. `)) ?? "";
  assert.match(step(2), /docs\/terms\.toml/);
  assert.match(step(5), /scripts\/check-prose\.mjs/);
  assert.match(step(5), /figure/i);
});
