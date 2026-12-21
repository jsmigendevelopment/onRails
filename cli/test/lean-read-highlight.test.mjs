import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3038 slice 4: highlight.md puts each kit rule right after the "Done when" check it serves, so the code block
// rendering path is read once, with its checks. A shorter read must not lose a rule, a check or a destination.
const SOURCE = ".agents/skills/stack-tanstack-start/references/tanstack/highlight.md";
const COPY = ".claude/skills/stack-tanstack-start/references/tanstack/highlight.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file at f5881ead8b01, before the cut.
const BEFORE_BYTES = 2560;
const DONE = "\n## Done when\n";

const text = read(SOURCE);
const cut = text.indexOf(DONE);
const done = text.slice(cut);
// One checklist item, whole line: the check followed by its rule.
const item = (check) => done.split("\n").find((l) => l.startsWith(`- [ ] ${check}`)) ?? "";

test("AC-highlight-1: WHEN displaying a highlighted line on a narrow page THEN imports, hydration, contrast and scrolling sit with their checks", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "highlight.md has a Done when section");
  assert.equal(text.indexOf(DONE, cut + 1), -1, "only one Done when section");
  assert.ok(!text.includes("## The kit's rules on top"), "the rules live with their checks, not in a separate list");
  assert.ok(Buffer.byteLength(text, "utf8") < BEFORE_BYTES, `the whole recipe is under ${BEFORE_BYTES} B`);

  // Language-only imports: the check, the subpath rule and why the root entry is out.
  const langs = item("Only the used languages are registered (no root import), and the chunk size is in the pull request.");
  assert.match(langs, /\*\*Import\*\* each language from its subpath\./);
  assert.match(langs, /The root `@tanstack\/highlight` is out: its `defaultHighlighter` uses `allLanguages`, which ships every grammar\./);

  // Hydration parity: the console check and the one shared highlighter module.
  const parity = item("Server and client markup match (no hydration warning in `e2e/security.spec.ts`'s console check).");
  assert.match(parity, /\*\*One highlighter module\*\* \(`lib\/highlighter\.ts` or the module that owns code display\), imported by the server render and the browser\./);

  // Contrast: the axe and screenshot check, token theming and the non-colour cue.
  const contrast = item("Token colours pass contrast on the code background in both themes (axe and the screenshot baselines).");
  assert.match(contrast, /\*\*Theme with tokens:\*\* map the `th-\*` classes to the app's CSS variables in `src\/styles\.css`/);
  assert.match(contrast, /light and dark under its `data-theme` selector, not a third-party theme's colours\./);
  assert.match(contrast, /\*\*Decorations\*\* for focus or diffs add a non-colour cue \(a marker or label\)/);
  assert.match(contrast, /the block keeps a text label for its language\./);

  // Block-local scrolling: the 320 px check and the overflow rule.
  const scroll = item("Long lines scroll inside the block; the page reflows at 320 px.");
  assert.match(scroll, /`overflow-x: auto`, focusable with a label\./);

  assert.equal((done.match(/^- \[ \] /gm) ?? []).length, 4, "the four Done when checks, no more, no fewer");
});

test("AC-highlight-1: WHEN the file is cut THEN the prompt, source, version, API findings and destinations survive", () => {
  // The official prompt, verbatim.
  assert.ok(text.includes(
    "> Add web-first syntax highlighting with TanStack Highlight. Register only the languages the site uses, share the synchronous highlighter between SSR and the browser, and theme its stable semantic classes with CSS. Use code-fence metadata, line decorations, or exact character ranges where useful, and preserve one compact markup tree across themes.",
  ), "the official prompt is verbatim");
  const kept = [
    // Entry point and source attribution.
    "Load with an issue whose `Recipes:` line says `highlight`: showing code with syntax colours.",
    "Source: tanstack.com/highlight, \"Copy Highlight prompt\" (`TanStack/tanstack.com` `src/components/landing/HighlightLanding.tsx`, commit `bc3e24a`), read 2026-11-23.",
    // Version.
    "`@tanstack/highlight` **1.2.12** on npm, checked 2026-11-23 (MIT, no peers).",
    // API findings.
    "Read in `TanStack/highlight` at `56630d1` (2026-11-14; npm 1.2.12 was published 2026-11-10, so re-check if the API matters).",
    "`createHighlighter({ languages })` from `@tanstack/highlight/core`, languages one per subpath (`@tanstack/highlight/languages/tsx`)",
    "`createThemeCss` from `/theme` with themes from `/themes/*`, decorations (`{ lines, className }` and zero-based character ranges)",
    "`createTanStackMarkdownHighlighter` at `/markdown`, and React helpers at `/react`.",
    "The output uses stable `th-*` classes (`th-code`, `th-token`, `th-keyword`, `th-line`). Every name in the prompt exists.",
  ];
  for (const k of kept) assert.ok(text.includes(k), `highlight.md still says: ${k}`);
  for (const h of ["## The official prompt", "## Version", "## API check", "## Done when"]) {
    assert.ok(text.includes(`\n${h}\n`), `the ${h} heading stays a link target`);
  }
});
