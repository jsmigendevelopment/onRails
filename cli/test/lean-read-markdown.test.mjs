import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3038 slice 3: markdown.md puts each kit rule right after the "Done when" check it serves, so the server rendering
// and extension selection path is read once, with its checks. A shorter read must not lose a rule, a check or a destination.
const SOURCE = ".agents/skills/stack-tanstack-start/references/tanstack/markdown.md";
const COPY = ".claude/skills/stack-tanstack-start/references/tanstack/markdown.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file at f5881ead8b01, before the cut.
const BEFORE_BYTES = 2843;
const DONE = "\n## Done when\n";

const text = read(SOURCE);
const cut = text.indexOf(DONE);
const done = text.slice(cut);
// One checklist item, whole line: the check followed by its rule.
const item = (check) => done.split("\n").find((l) => l.startsWith(`- [ ] ${check}`)) ?? "";

test("AC-markdown-1: WHEN rendering server-known Markdown THEN server HTML, extension budget, headings and unsafe input sit with their checks", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "markdown.md has a Done when section");
  assert.equal(text.indexOf(DONE, cut + 1), -1, "only one Done when section");
  assert.ok(!text.includes("## The kit's rules on top"), "the rules live with their checks, not in a separate list");
  assert.ok(Buffer.byteLength(text, "utf8") < BEFORE_BYTES, `the whole recipe is under ${BEFORE_BYTES} B`);

  // Server HTML: the check and the render-on-the-server rule on one item.
  const server = item("Server-known content (posts, docs) is in the server HTML.");
  assert.match(server, /\*\*Render on the server:\*\* parse once in the loader or at build time/);
  assert.match(server, /pass the serializable tree or HTML, so search engines get real content\./);

  // Extension budget: the check, its budget command and the subpath import rule.
  const ext = item("Only the extensions the content uses are imported (check the chunk in `pnpm check:budgets`).");
  assert.match(ext, /\*\*Import\*\* each from its subpath\./);

  // Accessible headings: the check and the styling rule.
  const a11y = item("Rendered content is axe clean in both themes, with a correct heading order.");
  assert.match(a11y, /prose styles \(headings, lists, code, tables\) use tokens in one place, no per-page overrides\./);
  assert.match(a11y, /Links get visible focus\./);
  assert.match(a11y, /Headings start below the page's `h1` and keep its order\./);

  // Unsafe input: the hostile-input test and the safe-defaults rule.
  const unsafe = item("A test renders hostile input (`<script>`, `javascript:` links, raw HTML) and shows it escaped or refused.");
  assert.match(unsafe, /raw HTML is escaped and executable URLs are refused\./);
  assert.match(unsafe, /Never set `allowHtml: true` for content a user or a model wrote;/);
  assert.match(unsafe, /trusted content that needs it is a security-review change \(the risky lane\)\./);

  assert.equal((done.match(/^- \[ \] /gm) ?? []).length, 4, "the four Done when checks, no more, no fewer");
});

test("AC-markdown-1: WHEN the rules are grouped THEN the rules without a check keep their place", () => {
  assert.match(done, /\*\*AI answers\*\*[^\n]*on each update, render the accumulated text with the streaming extension; keep no parser state between updates\./);
  assert.match(done, /\*\*Highlighting:\*\* its own recipe \(`highlight\.md`\), via the highlighter callback\./);
});

test("AC-markdown-1: WHEN the file is cut THEN the prompt, source, version, API findings and destinations survive", () => {
  // The official prompt, verbatim.
  assert.ok(text.includes(
    "> Build a technical content renderer with TanStack Markdown. Parse Markdown into a serializable document tree, render it with HTML, React, or Octane, and enable only the syntax extensions the product needs. For accumulated AI responses, use the optional streaming profile without carrying incremental parser state between updates. Preserve the safe defaults and deterministic output, and keep syntax highlighting as an explicit external integration.",
  ), "the official prompt is verbatim");
  const kept = [
    // Entry point and source attribution.
    "Load when an issue's `Recipes:` line says `markdown` (docs, posts, help text, AI answers).",
    "Source: tanstack.com/markdown, \"Copy Markdown prompt\" (`TanStack/tanstack.com` `src/components/landing/MarkdownLanding.tsx`, commit `bc3e24a`), read 2026-11-23.",
    // Version.
    "`@tanstack/markdown` **1.2.1** on npm, checked 2026-11-23 (MIT, zero runtime dependencies; React and Octane are optional peers).",
    // API findings.
    "Read in `TanStack/markdown` at `344e68e` (2026-11-19, 1.2.1).",
    "`parseMarkdown` and `renderHtml` (root and `/html`), `Markdown` from `/react`, the Octane adapter at `/octane`",
    "opt-in extensions at `/extensions/*` (`autolinks`, `callouts`, `headings`, `tabs`, `docs`, `framework`, `comment-components`, `streaming`)",
    "`streamingMarkdownExtension()` for accumulated AI text, and a `CodeHighlighter` callback (TanStack Highlight's `createTanStackMarkdownHighlighter`).",
    "Every name in the prompt exists. It is not full CommonMark, GFM or MDX: check the content against `docs/core-concepts/syntax-profile.md` first.",
  ];
  for (const k of kept) assert.ok(text.includes(k), `markdown.md still says: ${k}`);
  for (const h of ["## The official prompt", "## Version", "## API check", "## Done when"]) {
    assert.ok(text.includes(`\n${h}\n`), `the ${h} heading stays a link target`);
  }
});
