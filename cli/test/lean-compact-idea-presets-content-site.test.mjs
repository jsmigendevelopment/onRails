// #3245 slice 2 (M1): keep the content interview focused on the visitor in a shorter content-site preset.
//
// Route (current instructions): `idea`'s references/grill.md, "Profile and presets", sends the grill to presets/README.md;
// its table picks one preset, and the reader loads only that `<preset>.md`, confirms its "Preloaded" answers and asks
// its "Still ask" questions. The README's row already says what the content-site preset is for ("Marketing site,
// portfolio, blog or docs: fast, public, no accounts"), so the preset no longer repeats it in a `**For:**` line; every
// default, alternative and question stays.
//
// Task cost = README bytes + content-site.md. The README is untouched by this slice, so the task saves exactly the
// preset's cut. Neither file is loaded at startup, so startup bytes are unchanged (`node scripts/lean/context-size.mjs
// --json` measures that independently).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const README = "idea/presets/README.md";
const PRESET = "idea/presets/content-site.md";
// content-site.md's UTF-8 bytes on aimain before this slice (751e1eff), the same in both trees.
const BYTES_BEFORE = 775;

// The defaults to confirm: each must sit under "Preloaded", with every alternative it offers.
const PRELOADED = [
  "Cloudflare Web Analytics",
  "Turnstile on any form",
  "no accounts",
  "prerendered pages",
  "a performance budget aimed at Lighthouse 100",
  "full SEO (titles, share images, a sitemap, structured data)",
  "a spam-protected contact form with no auto-reply",
  "WCAG 2.2 AA",
  "home page, content pages, contact form, SEO and share images",
  "**Skip:** the layered API for a single form. One server function over a plain handler is enough.",
];

// The questions only the owner can answer: each must sit under "Still ask", never among the defaults.
const STILL_ASK = [
  "- Who it's for and the one action a visitor should take.",
  "- Where content is edited: in the repo (Markdown) or a CMS.",
  "- Brand, tone and any visual references. Ask this open first.",
];

// Words that mark a question topic; none may be answered by a default.
const QUESTION_TOPICS = [/who it's for/i, /audience/i, /\bvisitor\b/i, /\bCMS\b/, /\bMarkdown\b/, /\bbrand\b/i, /\btone\b/i];

const read = (tree, rel) => readFileSync(join(REPO, tree, rel), "utf8");

/** UTF-8 bytes of a kit file, cross-checked against the file system. */
function bytes(tree, rel) {
  const path = join(REPO, tree, rel);
  const size = Buffer.byteLength(read(tree, rel), "utf8");
  assert.equal(size, statSync(path).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return size;
}

/** The preset split into its two sections, or null for one that is missing its stable heading. */
function sections(text) {
  const pre = text.indexOf("\n## Preloaded (confirm, don't ask)\n");
  const ask = text.indexOf("\n## Still ask\n");
  if (pre < 0 || ask < 0 || ask < pre) return null;
  return { preloaded: text.slice(pre, ask), stillAsk: text.slice(ask) };
}

/** What a preset text is missing or misplaces for the task; empty means a reader can act on it. */
function problems(text) {
  const s = sections(text);
  if (!s) return ["a stable heading"];
  const out = [];
  if (!text.startsWith("# Preset: Content site\n")) out.push("the title");
  for (const line of PRELOADED) if (!s.preloaded.includes(line)) out.push(`default: ${line}`);
  for (const line of STILL_ASK) if (!s.stillAsk.includes(line)) out.push(`question: ${line}`);
  for (const re of QUESTION_TOPICS) if (re.test(s.preloaded)) out.push(`a question answered as a default: ${re}`);
  return out;
}

/**
 * What a reader takes for a public site with a form, given the owner's editing answer: the form defaults (confirmed, not
 * asked), and the questions that stay open (audience, where content is edited and the brand, asked open first).
 */
function plan(text, editAnswer) {
  const s = sections(text);
  if (!s) return null;
  const pre = s.preloaded.split("\n");
  const addons = pre.find((l) => l.startsWith("- **Add-ons:**")) ?? "";
  const floor = pre.find((l) => l.startsWith("- **Floor answers:**")) ?? "";
  const skip = pre.find((l) => l.startsWith("- **Skip:**")) ?? "";
  const asks = s.stillAsk.split("\n").filter((l) => l.startsWith("- "));
  const edit = asks.find((l) => l.startsWith("- Where content is edited:")) ?? "";
  const editOptions = (edit.match(/^- Where content is edited: (.+)\.$/)?.[1] ?? "").split(/ or /).filter(Boolean);
  const brand = asks.find((l) => l.startsWith("- Brand,")) ?? "";
  return {
    form: {
      spam: /Turnstile on any form/.test(addons),
      contact: /a spam-protected contact form with no auto-reply/.test(floor),
      handler: /One server function over a plain handler is enough\./.test(skip),
    },
    audienceOpen: asks.some((l) => /^- Who it's for and the one action a visitor should take\.$/.test(l)),
    editOpen: editOptions.some((o) => o.includes(editAnswer)),
    editOptions,
    brandOpenFirst: /Ask this open first\.$/.test(brand),
    asks: asks.length,
  };
}

// A realistic prompt and a nearby alternative: the same public portfolio with a contact form, one edited as Markdown in
// the repo, one through a CMS. Either way the form defaults are confirmed and audience, editing and brand stay questions.
const CASES = [
  { prompt: "A portfolio site for my illustration work, with a contact form so art directors can reach me", edit: "Markdown" },
  { prompt: "The same illustration portfolio and contact form, but my agent wants to update the gallery from a CMS", edit: "CMS" },
];

test("AC-12-2: WHEN a public portfolio has a form THEN the form default remains separate from audience, editing location and the open brand question", () => {
  const [a, b] = TREES.map((tree) => read(tree, PRESET));
  assert.equal(a, b, "the .agents and .claude copies are byte-identical");
  for (const tree of TREES) {
    const text = read(tree, PRESET);
    assert.deepEqual(problems(text), [], `${tree}: nothing required is missing or misplaced`);
    for (const { prompt, edit } of CASES) {
      const p = plan(text, edit);
      assert.deepEqual(p.form, { spam: true, contact: true, handler: true }, `${tree} "${prompt}": the form defaults are confirmed, not asked`);
      assert.ok(p.audienceOpen, `${tree} "${prompt}": who it's for and the visitor's one action stay a question`);
      assert.ok(p.editOpen, `${tree} "${prompt}": ${edit} is one open answer to where content is edited`);
      assert.deepEqual(p.editOptions, ["in the repo (Markdown)", "a CMS"], `${tree} "${prompt}": both editing locations stay offered`);
      assert.ok(p.brandOpenFirst, `${tree} "${prompt}": the brand question is asked open first`);
      assert.equal(p.asks, STILL_ASK.length, `${tree} "${prompt}": no question added or removed`);
    }
    // The README route still picks this preset and says what it is for, which the preset no longer repeats.
    assert.match(read(tree, README), /^\| `content-site` \| Marketing site, portfolio, blog or docs: fast, public, no accounts \|$/m);
  }
});

test("AC-12-2: the task reads fewer bytes than before; startup is not part of the cost", () => {
  for (const tree of TREES) {
    const after = bytes(tree, PRESET);
    assert.ok(after < BYTES_BEFORE, `${tree}: content-site.md ${after} B < ${BYTES_BEFORE} B`);
    const readme = bytes(tree, README);
    assert.ok(readme + after < readme + BYTES_BEFORE, `${tree}: task ${readme + after} B < ${readme + BYTES_BEFORE} B`);
  }
});

test("AC-12-2 catches: a shorter preset that drops a choice or instruction, moves a question into the defaults, or differing host copies", () => {
  const text = read(TREES[0], PRESET);
  const cuts = [
    ["dropped form spam protection", text.replace(", Turnstile on any form", "")],
    ["a dropped contact-form default", text.replace("; a spam-protected contact form with no auto-reply", "")],
    ["a dropped single-handler instruction", text.replace(" One server function over a plain handler is enough.", "")],
    ["a dropped floor answer", text.replace("; prerendered pages", "")],
    ["a dropped audience question", text.replace("- Who it's for and the one action a visitor should take.\n", "")],
    ["a dropped editing option", text.replace("in the repo (Markdown) or a CMS", "in the repo (Markdown)")],
    ["a dropped open-first rule", text.replace(" Ask this open first.", "")],
    ["a dropped brand question", text.replace("- Brand, tone and any visual references. Ask this open first.\n", "")],
    ["a dropped heading", text.replace("## Still ask\n", "")],
    ["editing turned into a default", text.replace("- Where content is edited: in the repo (Markdown) or a CMS.\n", "").replace("- **Skip:**", "- **Content:** Markdown in the repo.\n- **Skip:**")],
  ];
  for (const [name, cut] of cuts) {
    assert.notEqual(cut, text, `${name} changes the text`);
    assert.notDeepEqual(problems(cut), [], `${name} is caught`);
  }
  assert.equal(plan(cuts[0][1], "Markdown").form.spam, false, "without Turnstile the form loses its spam default");
  assert.equal(plan(cuts[5][1], "CMS").editOpen, false, "without the CMS option that answer is no longer offered");
  assert.equal(plan(cuts[6][1], "Markdown").brandOpenFirst, false, "without the rule the brand question is no longer open first");
  const drifted = text.replace("visual references", "mood boards");
  assert.notEqual(drifted, read(TREES[1], PRESET), "a differing host copy is caught by the identity check");
});
