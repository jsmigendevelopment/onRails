// Tests for #3039 slice 3: stack-tanstack-start/references/code-rules.md groups the rules table by the command that
// reports a failure (`pnpm lint`, `pnpm check`, `pnpm check:merge`, `pnpm pr:rules`). A failed lint rule reads the
// intro and the `pnpm lint` group and stops. Every row stays word for word, once, and "Making an exception" stays once
// at the end, linked from the intro. Reads both source mirrors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MIRRORS = [".agents/skills/stack-tanstack-start", ".claude/skills/stack-tanstack-start"];
const REFERENCE = "references/code-rules.md";
const read = (path) => readFileSync(join(ROOT, path), "utf8").replaceAll("\r\n", "\n");
// The whole file an agent read for this task before the split, in UTF-8 bytes, at f5881ead8b01 and on aimain d527a59a.
const BYTES_BEFORE = 4606;
const HEADER = "| Rule | Check | Where |";
// Every row of the table before the split, word for word, under the command that reports it.
const GROUPS = {
  "`pnpm lint`": [
    "| No floating or misused promises; exhaustive `switch` over a union | typescript-eslint `recommendedTypeChecked` with `projectService`, plus `switch-exhaustiveness-check` | `eslint.config.js` |",
    "| No `any`, `as unknown as`, `@ts-ignore`; `@ts-expect-error` needs ` -- <reason> (#n)` | `no-explicit-any`, `no-restricted-syntax`, `ban-ts-comment` (`descriptionFormat`) | `eslint.config.js` |",
    "| `eslint-disable` needs ` -- <reason> (#n)` | `@eslint-community/eslint-comments/require-description`, `local/exception-needs-issue` | `eslint-rules.js` |",
    "| No `console` except `src/lib/logger.ts` (scripts and build configs may print) | `no-console` | the logger: one JSON line, secrets masked by key |",
    "| No bare TODO, FIXME, XXX or HACK: `TODO(#12): ...` | `local/todo-needs-issue` | `eslint-rules.js` |",
    "| Files fail at 500 lines (warn at 300), skipping blanks and comments; functions warn past 60 lines, complexity past 15 | `max-lines`, `size/max-lines-soft`, `max-lines-per-function`, `complexity` | tests skip the function length |",
    "| No empty catch; no unused catch binding | `no-empty`, `no-unused-vars` with `caughtErrors: all` | |",
    "| kebab-case files and folders (routes keep TanStack's `__root`, `$id`, `_`); no `../../` (use `@/`); sorted imports; no `index.ts` barrel | `check-file`, `no-restricted-imports`, `simple-import-sort` | scripts may use relative paths |",
    "| Tokens only: no arbitrary Tailwind value, palette colour class or raw colour literal | `better-tailwindcss/no-restricted-classes`, `no-restricted-syntax` | token files: `src/styles.css`, `src/lib/site.ts`, `src/lib/plain-page.ts`; shadcn primitives in `src/components/ui` keep their classes |",
    "| Module boundaries | `eslint-plugin-boundaries` | `eslint.config.js` |",
    "| Type-safe links: no raw internal `<a href=\"/...\">`, no `to` built from a template or `+`, no `navigate('/path')` | `no-restricted-syntax` (`routing` in `eslint.config.js`) | `<Link to=\"/notes/$noteId\" params={{ noteId }}>`; external and `#` links are fine; `reloadDocument` for a full load |",
    "| A Zustand store (`src/stores/`, `src/modules/*/stores/`, `*-store.ts`) imports no Query, module hooks, server code or wire types | `no-restricted-imports` | server data lives in TanStack Query only |",
    "| A route's `ssr` other than the default says why in a comment above it; `ssr: true` is never written | `local/ssr-needs-reason` | `eslint-rules.js`; tests: `scripts/lint/lint-rules.test.ts` |",
  ],
  "`pnpm check`": [
    "| Unused files, exports, dependencies | knip | `knip.jsonc`, in `pnpm check` |",
    "| Duplicated code over 3% of lines (60 tokens, tests ignored) | jscpd | `.jscpd.json`, `pnpm dupes`, in `pnpm check` |",
    "| A migration drops or renames a column or table, adds NOT NULL without a default, or stores money in a float | `scripts/check-migrations.ts` | in `pnpm check`; replays all migrations, catching a Drizzle SQLite table rebuild that loses a column |",
  ],
  "`pnpm check:merge`": [
    "| Known-bad TypeScript and React patterns | Semgrep `p/typescript` and `p/react` | `pnpm check:merge` (a local `semgrep`, else Docker) |",
    "| Pages don't change by accident | Playwright `toHaveScreenshot`, every route, both themes, desktop and phone | `pnpm test:visual --docker`, in `pnpm check:merge` |",
  ],
  "`pnpm pr:rules`": [
    "| A pull request says `Closes #<n>` (or Fixes, Resolves) from a `feat|fix|chore/<n>-name` branch | `scripts/pr/rules.ts` | `pnpm pr:rules <n>`; `no-issue` label skips it, Dependabot is exempt |",
    "| Under 1,000 changed lines, lockfiles, generated files and test fixtures not counted | the kit's `pr-size.mjs` (`coordinate`) | `pnpm pr:rules <n>`; exception: `size-exception` label plus a `Size exception: <reason>` line in the description |",
  ],
};
// The exception requirements, word for word, kept once in their own section.
const EXCEPTION = [
  "Only when the rule is truly wrong for this line: a comment on that line or the one above, with the reason and an issue to remove it. The reviewer flags every one.",
  "// eslint-disable-next-line no-console -- the build prints its own summary (#42)",
  "// @ts-expect-error -- the SDK's type is wrong until v3 (#42)",
  "// TODO(#42): page the list once there are more than 100",
  "A migration the person agreed may drop or rename (nothing to keep yet) carries `-- migration-lint-allow <rule>: <reason> (#42)` in its SQL.",
  "Never add a file to `knip.jsonc` or `.jscpd.json` ignores to silence a finding: delete the unused code or extract the duplicate.",
];

/** The text under a `## ` heading, up to the next `## ` heading. */
function section(text, heading) {
  const start = text.indexOf(`\n## ${heading}\n`);
  assert.ok(start >= 0, `missing ## ${heading}`);
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start + 1, end < 0 ? undefined : end + 1);
}

/** GitHub's anchor for a heading: lower case, punctuation dropped, spaces to hyphens. */
const slug = (heading) => heading.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, "").replaceAll(" ", "-");

test("AC-coderules-1: WHEN tracing a failed lint rule THEN the short route identifies the owning rule and file and keeps the existing exception requirements available without duplicating them", () => {
  const texts = MIRRORS.map((m) => read(`${m}/${REFERENCE}`));
  assert.equal(texts[0], texts[1], "both mirrors hold the same reference");
  const ref = texts[0];

  // The intro keeps the load trigger and the prohibition, then routes by command and links every group.
  const intro = ref.slice(0, ref.indexOf("\n## "));
  assert.match(intro, /^Load when you diagnose a lint or check result, or change a code rule, its config or an exception\./m);
  assert.ok(intro.includes("never weaken a rule, a check or a budget to get green; fix the code, or make an exception as below."));
  assert.ok(intro.includes("**What fails the build, and where:** find the command that reported the failure, read its group and stop."));
  const headings = [...ref.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(headings, [...Object.keys(GROUPS), "Making an exception"], "one group per command, then the exception");
  const anchors = [...intro.matchAll(/\]\(#([^)]+)\)/g)].map((m) => m[1]);
  assert.deepEqual(anchors, headings.map(slug), "the intro links every group and the exception, and each link resolves");
  assert.match(intro, /\[`pnpm lint`\]\(#pnpm-lint\): ESLint, and the message names the rule\./);
  assert.match(intro, /Before any exception or ignore, read \[Making an exception\]\(#making-an-exception\): it holds for every group\./);

  // Every row survives word for word, once, under the command that reports it, with its rule and file.
  let rows = 0;
  for (const [heading, expected] of Object.entries(GROUPS)) {
    const group = section(ref, heading);
    assert.ok(group.includes(`${HEADER}\n|---|---|---|\n`), `${heading} keeps the Rule | Check | Where columns`);
    const found = group.split("\n").filter((l) => l.startsWith("| ") && l !== HEADER);
    assert.deepEqual(found, expected, `${heading} holds exactly its rows, in order`);
    for (const row of expected) assert.equal(ref.indexOf(row), ref.lastIndexOf(row), "each row appears once");
    rows += expected.length;
  }
  assert.equal(rows, 20, "no row added or dropped");
  const lint = section(ref, "`pnpm lint`");
  assert.ok(lint.includes("`local/todo-needs-issue` | `eslint-rules.js`"), "a lint rule names its owning file");
  assert.ok(lint.includes("`no-console` | the logger"), "a lint rule names where it lives");

  // The exception requirements stay in one place and nowhere else.
  const exception = section(ref, "Making an exception");
  for (const phrase of EXCEPTION) {
    assert.ok(exception.includes(phrase), `the exception section keeps "${phrase.slice(0, 50)}…"`);
    assert.equal(ref.indexOf(phrase), ref.lastIndexOf(phrase), "each exception requirement appears once");
  }
  assert.ok(!lint.includes("eslint-disable-next-line"), "the lint group carries no second copy of the examples");

  // The read for a failed lint rule stops at the next group: fewer bytes than the whole file before, and still fewer
  // when the agent also reads the exception section.
  const readBytes = Buffer.byteLength(ref.slice(0, ref.indexOf("\n## `pnpm check`\n") + 1), "utf8");
  assert.ok(readBytes < BYTES_BEFORE * 0.75, `lint read ${readBytes} B is under three quarters of ${BYTES_BEFORE} B`);
  assert.ok(readBytes + Buffer.byteLength(exception, "utf8") < BYTES_BEFORE, "lint plus the exception section still reads less");
});

test("AC-coderules-1: the existing callers still reach the reference", () => {
  for (const mirror of MIRRORS) {
    const entry = read(`${mirror}/SKILL.md`);
    assert.ok(entry.includes("](references/code-rules.md)"), `${mirror}/SKILL.md still links the reference`);
    assert.match(entry, /^\| `references\/code-rules\.md` \| Diagnosing a lint or check result/m, `${mirror}/SKILL.md still indexes it`);
  }
});
