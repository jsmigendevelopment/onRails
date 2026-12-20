import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3038 slice 2: charts.md puts each kit rule right after the "Done when" check it serves, so the rendering choices
// and their verification steps are read together once. A shorter read must not lose a rule, a check or a destination.
const SOURCE = ".agents/skills/stack-tanstack-start/references/tanstack/charts.md";
const COPY = ".claude/skills/stack-tanstack-start/references/tanstack/charts.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file at f5881ead8b01, before the cut.
const BEFORE_BYTES = 3355;
const DONE = "\n## Done when\n";

const text = read(SOURCE);
const cut = text.indexOf(DONE);
const done = text.slice(cut);
// One checklist item, whole line: the check followed by its rule.
const item = (check) => done.split("\n").find((l) => l.startsWith(`- [ ] ${check}`)) ?? "";

test("AC-charts-1: WHEN a server-rendered chart hydrates THEN final sizing, typed callbacks, keyboard and the text alternative sit with their checks", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "charts.md has a Done when section");
  assert.equal(text.indexOf(DONE, cut + 1), -1, "only one Done when section");
  assert.ok(Buffer.byteLength(text, "utf8") < BEFORE_BYTES, `the whole recipe is under ${BEFORE_BYTES} B`);

  // Final sizing: the check and the SSR rule on one item.
  const size = item("The server render has the final size: no layout shift on hydration.");
  assert.match(size, /\*\*SSR:\*\* the React adapter renders SVG on the server, so give `initialWidth` and `height`\./);
  assert.match(size, /Use `ssr: 'data-only'` only if a chart truly can't render on the server\./);

  // Typed callbacks: the check and where definitions live.
  const typed = item("Tooltip and focus callbacks are typed with the app's own row type.");
  assert.match(typed, /\*\*Definitions\*\* at module scope, or `useMemo` when they capture props\./);

  // Keyboard navigation and the text alternative: the check and the accessibility rule.
  const a11y = item("The chart has a specific `ariaLabel`, a text alternative for its numbers, and works by keyboard.");
  assert.match(a11y, /"Monthly revenue against retention, sized by seats"/);
  assert.match(a11y, /the built-in focus behaviour/);
  assert.match(a11y, /a table or summary beside the chart/);
  assert.match(a11y, /Add a legend and labels or shapes: colour is never the only channel\./);
});

test("AC-charts-1: WHEN the rules are grouped THEN the other checks keep their rules and no check is lost", () => {
  const colour = item("Colours come from tokens and pass contrast in both themes (axe, and the screenshot baselines).");
  assert.match(colour, /CSS variables in `src\/styles\.css`/);
  assert.match(colour, /A new chart token is the person's call\. No hex in components: lint refuses raw colours\./);

  const states = item("Empty, loading and error states are designed and tested.");
  assert.match(states, /a same-height skeleton of the chart's box, `EmptyState` for no data, `ErrorState` for a failed load\./);

  assert.equal((done.match(/^- \[ \] /gm) ?? []).length, 5, "the five Done when checks, no more, no fewer");
  assert.match(done, /\*\*Cost\*\*[^\n]*import only the subpaths used, lazy-load a chart below the fold, and record the chunk size in the pull request\./);
});

test("AC-charts-1: WHEN the file is cut THEN the prompt, source, version, API findings and destinations survive", () => {
  // The official prompt, verbatim.
  assert.ok(text.includes(
    "> Using TanStack Charts and the accounts array in this project, plot monthlyRevenue on x and retention on y. Size each point by seats with an explicit square-root radius scale, color it by segment, and preserve the original Account rows for typed tooltip and focus callbacks. Use the compact linear scale from @tanstack/charts/scales/linear so TanStack Charts can infer the domains, add the tooltip behavior from @tanstack/charts/tooltip, and render it through the React adapter with a useful ariaLabel.",
  ), "the official prompt is verbatim");
  const kept = [
    // Entry point and source attribution.
    "Load for an issue whose `Recipes:` line says `charts`. Also read `dataviz` for chart form and colour, if available.",
    "Source: tanstack.com/charts, \"Copy Charts prompt\" (`TanStack/tanstack.com` `src/components/landing/ChartsLanding.tsx`, commit `bc3e24a`), read 2026-11-23.",
    // Version.
    "Install `@tanstack/charts` **1.5.0** only (npm, checked 2026-11-23; MIT; each framework adapter is a subpath and an optional peer). Skip `@tanstack/react-charts` 1.5.0: a separate wrapper the docs don't use.",
    // API findings.
    "Read in `TanStack/charts` at `b236dae` (2026-11-07, package version 1.5.0).",
    "`Chart` from `@tanstack/charts/react` with `definition`, `ariaLabel`, `height`, `initialWidth` and `onFocusChange` (typed with the original row). Dot marks take `rScale`.",
    "**Not in the package:** a square-root scale. The docs (`concepts/scales-and-d3.md`) inject `scaleSqrt` from `d3-scale`, only a transitive dependency.",
    "`rScale: (seats) => Math.sqrt(seats) * k`",
    "For 1.5.0 read the `v1.5.0` tag's docs; `main` can run ahead of the release.",
  ];
  for (const k of kept) assert.ok(text.includes(k), `charts.md still says: ${k}`);
});
