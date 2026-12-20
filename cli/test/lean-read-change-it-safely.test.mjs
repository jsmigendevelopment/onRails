// Tests for #3039 slice 4: stack-tanstack-start/references/change-it-safely.md sends a growing route chunk to its own
// short budget section (the budget report, then lazy loading, then a justified increase) and stops there, before the
// unrelated paired-file recipes. Every recipe and every file it pairs stays below. Reads both source mirrors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MIRRORS = [".agents/skills/stack-tanstack-start", ".claude/skills/stack-tanstack-start"];
const REFERENCE = "references/change-it-safely.md";
const read = (path) => readFileSync(join(ROOT, path), "utf8").replaceAll("\r\n", "\n");
// The whole file an agent read for this task before the split, in UTF-8 bytes, at f5881ead8b01 and on aimain eada98c9.
const BYTES_BEFORE = 3233;
// What the budget route must keep: the report, lazy loading, the increase rule and the measurements.
const BUDGET = [
  "**A budget:** `scripts/budgets/check-budgets.ts`, gzip bytes per page (initial JS, route JS, CSS) and per lazy chunk.",
  "Find what grew (`pnpm check:budgets --json`, then grep the chunk).",
  "lazy-load heavy client-only code the first paint doesn't need.",
  "Lower a budget when the app shrinks; raise one only with the cause in the pull request.",
  "Measured 2026-11-23, initial: `/` 136.4 KB, `/notes` 143.9 KB, a note's page 144.0 KB (about 8 KB of each is its own route chunks).",
  "Lazy: Clerk 34.3 KB, the note forms 36.7 KB (TanStack Form and classic Zod, `lazy-note-forms.tsx`, with a form-shaped skeleton while loading), the toaster (Sonner) 9.2 KB.",
  "Research target: 150 KB gzip per page.",
];
// Every other recipe, word for word from before the split, in order: the files that change together.
const PAIRED = [
  "- **A security header:** change `SECURITY_HEADERS` and the `/*` block of `public/_headers` together (the unit test fails otherwise). Never let two `_headers` rules matching one file set the same header: Cloudflare joins them with a comma.",
  "- **The CSP:** change `pageCsp()`, never the header string in the guard. To allow a third-party service, add its exact origin to `CSP_EXTRA`. Never add `'unsafe-inline'`, `'unsafe-eval'`, `'strict-dynamic'` or `*` to `script-src`. An inline script needs `nonce={useRouter().options.ssr?.nonce}`. Run `pnpm test:e2e`: the per-route test fails on any violation.",
  "- **A limit:** `MAX_BODY_BYTES` for server functions; `ratelimits` in `wrangler.jsonc` for the rate (10- or 60-second periods, per location and approximate: a burst guard, not a quota). A daily quota needs storage (D1 or a Durable Object). Put certain junk in a Cloudflare WAF rule, where a block isn't even counted.",
  "- **The crawler policy:** `AI_TRAINING_CRAWLERS` in `src/lib/seo-files.ts`. Re-check names in each vendor's docs. Cloudflare's AI \"Training\" setting must be Allow or Disallow, never Block (Block also stops Google, Bing and Apple search). The person changes dashboard settings.",
  "- **A path a protected test site must leave open** (a signed webhook): add it to `OPEN_PATHS` in `src/lib/open-paths.ts` (exact, or a prefix ending in `/*`), update its unit test, and rerun setup-cloudflare: it updates the Access app's public paths, which the Worker's JWT check skips too. Never open a page or `/api/v1`.",
  "- **A variable:** add it to `src/lib/env-schema.ts`, `.env.example` and, for a secret, `src/env.d.ts`. Build-time values are public; secrets are runtime only, set per environment (`wrangler secret put NAME --env test`).",
  "- **A binding** (queue, bucket, var, Hyperdrive): add it at the top level and inside `env.test` and `env.production` with that environment's resource name. Add a var to that environment's existing `\"vars\"` block, never a second `\"vars\"` key (the later one wins and drops `LAUNCHED`, which closes the site). Bindings are not inherited: a missing one becomes optional in the generated types and `pnpm typecheck` fails. Then rerun `setup-cloudflare`.",
];

/** The text under a `## ` heading, up to the next `## ` heading. */
function section(text, heading) {
  const start = text.indexOf(`\n## ${heading}\n`);
  assert.ok(start >= 0, `missing ## ${heading}`);
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start + 1, end < 0 ? undefined : end + 1);
}

test("AC-changeitsafely-1: WHEN investigating a growing route chunk THEN the short route points to the budget report and lazy loading before a justified increase and preserves all paired file changes for the other cases", () => {
  const texts = MIRRORS.map((m) => read(`${m}/${REFERENCE}`));
  assert.equal(texts[0], texts[1], "both mirrors hold the same reference");
  const ref = texts[0];

  // The intro keeps the load trigger and the rules pointer, then routes a growing chunk to the budget and stops there.
  const intro = ref.slice(0, ref.indexOf("\n## "));
  assert.match(intro, /^Load this before changing a budget, a security header or the CSP, a limit, the crawler policy, a path a protected test site leaves open, a variable or a binding\./m);
  assert.ok(intro.includes("Each item names every file that changes together."));
  assert.ok(intro.includes("`SKILL.md` keeps the rules for every change (`pnpm check` green, never weaken a check, public versus private values)."));
  assert.match(intro, /route chunk grew[^\n]*\[A budget\]\(#a-budget\) and stop\./);
  assert.match(intro, /Any other change: skip to \[Paired file changes\]\(#paired-file-changes\)\./);
  assert.ok(ref.indexOf("\n## A budget\n") < ref.indexOf("\n## Paired file changes\n"), "the budget route comes first");

  // The budget route: report, then lazy loading, then an increase only with its cause. Measurements kept.
  const budget = section(ref, "A budget");
  for (const phrase of BUDGET) assert.ok(budget.includes(phrase), `the budget route keeps "${phrase}"`);
  const report = budget.indexOf("`pnpm check:budgets --json`");
  const lazy = budget.indexOf("lazy-load heavy client-only code");
  const raise = budget.indexOf("raise one only with the cause in the pull request");
  assert.ok(report < lazy && lazy < raise, "report, then lazy loading, then a justified increase");
  for (const other of ["SECURITY_HEADERS", "pageCsp()", "MAX_BODY_BYTES", "AI_TRAINING_CRAWLERS", "OPEN_PATHS", "env-schema.ts", "env.test"]) {
    assert.ok(!budget.includes(other), `the budget route carries no unrelated recipe (${other})`);
  }

  // Every other recipe survives word for word and in order, and nowhere else.
  const paired = section(ref, "Paired file changes");
  let at = -1;
  for (const item of PAIRED) {
    const next = paired.indexOf(item);
    assert.ok(next > at, `paired file changes keep, in order: "${item.slice(0, 40)}…"`);
    assert.equal(ref.indexOf(item), ref.lastIndexOf(item), "each recipe appears once");
    at = next;
  }
  assert.equal(paired.split("\n").filter((l) => l.startsWith("- **")).length, PAIRED.length, "no recipe added or dropped");

  // The read for a growing chunk stops at the paired changes: well under half the whole file before.
  const readBytes = Buffer.byteLength(ref.slice(0, ref.indexOf("\n## Paired file changes\n") + 1), "utf8");
  assert.ok(readBytes * 2 < BYTES_BEFORE, `budget read ${readBytes} B is under half of ${BYTES_BEFORE} B`);
});

test("AC-changeitsafely-1: the existing callers still reach the reference", () => {
  for (const mirror of MIRRORS) {
    const entry = read(`${mirror}/SKILL.md`);
    assert.ok(entry.includes("](references/change-it-safely.md)"), `${mirror}/SKILL.md still links the reference`);
    assert.match(entry, /^\| `references\/change-it-safely\.md` \| Changing a budget/m, `${mirror}/SKILL.md still indexes it`);
  }
});
