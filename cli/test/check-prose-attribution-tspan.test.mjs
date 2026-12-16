// #1146: a dash line counts as a quote's attribution only when it names someone, and a word an editor split across
// tspans placed with x on one line is still read as one word.
import { test } from "node:test";
import assert from "node:assert/strict";
import { attributed, extractBlocks } from "../../.agents/skills/writing-for-people/scripts/prose-extract.mjs";
import { only, project, run } from "./check-prose-helpers.mjs";

const terms = (r) => only(r.findings, "term").map((f) => [f.file, f.line, f.found]);
const check = (files) => run(project({ files }), Object.keys(files));

test("AC-1146-1: WHEN the quote ends with `> — Then link it in the pull request` THEN the ticket above it is reported", () => {
  const r = check({ "q.md": "> Open a ticket for every change\n> — Then link it in the pull request\n" });
  assert.deepEqual(terms(r), [["q.md", 1, "ticket"]]);
  assert.equal(r.code, 1);
});

test("AC-1146-1: WHEN a dash line starts with a sentence word, runs past four capitalised words or holds a clause THEN the quote is read", () => {
  const files = {
    "but.md": "> Open a ticket for every change\n> — But do it twice\n",
    "then.md": "> Open a ticket for every change\n> — Then Ship It\n",
    "five.md": "> Open a ticket for every change\n> — Ship Every Change With Reviews\n",
  };
  const r = check(files);
  assert.deepEqual(terms(r), [["but.md", 1, "ticket"], ["then.md", 1, "ticket"], ["five.md", 1, "ticket"]]);
  assert.equal(r.code, 1);
  for (const last of ["— Run It", "-- Open Source", "~ So Be It", "— Ada wrote this", "— The ticket queue fills up", "— The ticket is done", "— The Team Has Spoken", "— A ticket queue grows", "\u2014 Don\u2019t Skip It", "— Grace Hopper, it was never done", "— Ada Lovelace, then link it in the PR", "— Ada Lovelace, and open one", "— Grace Hopper, but nobody listened"]) {
    assert.equal(attributed(["Said here.", last]), false, last);
  }
});

test("AC-1146-2: WHEN it ends with `> — Ada Lovelace` or `> — Grace Hopper, Navy` THEN the quote is still skipped", () => {
  const files = { "ada.md": "> A ticket a day.\n> — Ada Lovelace\n", "grace.md": "> A ticket a day.\n> — Grace Hopper, Navy\n" };
  const r = check(files);
  assert.deepEqual(terms(r), []);
  assert.equal(r.code, 0);
  for (const last of ["— Ludwig van Beethoven", "-- The New York Times", "— An Editor, Example Press"]) {
    assert.equal(attributed(["Said here.", last]), true, last);
  }
});

test("AC-1146-3: WHEN `<tspan x=\"0\">tic</tspan><tspan x=\"12\">ket</tspan>` sits on one line THEN ticket is reported", () => {
  const svg = '<svg>\n<text><tspan x="0">tic</tspan><tspan x="12">ket</tspan></text>\n</svg>\n';
  const r = check({ "k.svg": svg });
  assert.deepEqual(terms(r), [["k.svg", 2, "ticket"]]);
  assert.equal(r.code, 1);
  assert.deepEqual(extractBlocks("k.svg", svg).map((b) => [b.text, b.joined]), [["tic ket", "ticket"]]);
});

test("AC-1146-3: WHEN the tspans keep the line with dy=\"0\" or the same y THEN they join, and a ticket in both readings is reported once", () => {
  const files = {
    "dy.svg": '<svg><text><tspan x="0">tic</tspan><tspan x="12" dy="0">ket</tspan></text></svg>',
    "y.svg": '<svg><text><tspan x="0" y="9">tic</tspan><tspan x="12" y="9">ket</tspan></text></svg>',
    "text-y.svg": '<svg><text y="9"><tspan x="0">tic</tspan><tspan x="12" y="9.0">ket</tspan></text></svg>',
    "once.svg": '<svg><text><tspan x="0">A ticket </tspan><tspan x="40">now</tspan></text></svg>',
  };
  const r = check(files);
  assert.deepEqual(terms(r), [["dy.svg", 1, "ticket"], ["y.svg", 1, "ticket"], ["text-y.svg", 1, "ticket"], ["once.svg", 1, "ticket"]]);
});

test("AC-1146-4: WHEN the second tspan has dy=\"1.2em\" THEN the words stay separate", () => {
  const files = {
    "dy.svg": '<svg><text><tspan x="0">tic</tspan><tspan x="12" dy="1.2em">ket</tspan></text></svg>',
    "y.svg": '<svg><text><tspan x="0" y="9">tic</tspan><tspan x="12" y="20">ket</tspan></text></svg>',
  };
  const r = check(files);
  assert.deepEqual(terms(r), []);
  assert.equal(r.code, 0);
  assert.deepEqual(extractBlocks("dy.svg", files["dy.svg"]).map((b) => [b.text, b.joined]), [["tic ket", undefined]]);
});

// #1518, from PR #1515's review: a title-case or all-caps order, or a lower-case clause after a comma, is the writer's text.
const ORDERS = ["— Ship It Now", "— SHIP IT", "— MOVE FAST", "— Ada Lovelace, ship it today", "— Write Tests First", "— Merge Every Change",
  "— Because It Works", "— Grace Hopper, nobody listened", "— Grace Hopper, Navy, ship it"];

test("AC-1518-1: WHEN the quote ends with `> — Ship It Now`, `> — SHIP IT` or `> — Ada Lovelace, ship it today` THEN the ticket above it is reported", () => {
  const files = Object.fromEntries(ORDERS.map((last, i) => [`o${i}.md`, `> Open a ticket for every change\n> ${last}\n`]));
  const r = check(files);
  assert.deepEqual(terms(r), ORDERS.map((_, i) => [`o${i}.md`, 1, "ticket"]));
  assert.equal(r.code, 1);
});

test("AC-1518-2: WHEN it ends with `> — Ada Lovelace`, `> — Grace Hopper, Navy` or `> — The New York Times` THEN the quote is still skipped", () => {
  const names = ["— Ada Lovelace", "— Grace Hopper, Navy", "— The New York Times", "— NASA", "— Catherine of Aragon",
    "— Ludwig van Beethoven", "— Grace Hopper, of the Navy"];
  const r = check(Object.fromEntries(names.map((last, i) => [`n${i}.md`, `> Open a ticket for every change\n> ${last}\n`])));
  assert.deepEqual(terms(r), []);
  assert.equal(r.code, 0);
  for (const last of names) assert.equal(attributed(["Said here.", last]), true, last);
});
