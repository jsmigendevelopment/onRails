// #3267 slice 3: a builder doing the web starter's first local run reads the top of slice-0.md through step 5 and
// stops, instead of reading the hosted setup too. The cut must keep the ordered local checks, the example module and
// a way back to the hosted steps (6 to 10), in the source and its host copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const SOURCE = ".agents/skills/stack-tanstack-start/references/slice-0.md";
const MIRROR = ".claude/skills/stack-tanstack-start/references/slice-0.md";
const SKILL = ".agents/skills/stack-tanstack-start/SKILL.md";
// The source on aimain before this slice (9913f569), in UTF-8 bytes. Its intro named no point where the local work
// ends, so a first local run read all of it.
const BASE_BYTES = 6076;
const bytes = (s) => Buffer.byteLength(s, "utf8");

const at = (text, n) => text.search(new RegExp(`^${n}\\. `, "m"));
/** Numbered step n, from its line to the next top-level step (or the end). */
const step = (text, n) => text.match(new RegExp(`^${n}\\. [\\s\\S]*?(?=^\\d+\\. |(?![\\s\\S]))`, "m"))?.[0] ?? "";
/** What a first local run reads: the top through step 5, stopping where step 6 begins. */
const localRead = (text) => text.slice(0, at(text, 6));
/** What a run resuming at hosted setup reads: the intro, then step 6 to the end. */
const hostedRead = (text) => text.slice(0, at(text, 1)) + text.slice(at(text, 6));

// Realistic prompt: "The starter is copied and renamed. Run it locally for the first time and prove it works before
// any GitHub or Cloudflare setup." Each step the local run needs, with the details it can't act without.
const LOCAL = [
  [1, ["`npx degit jsmigendevelopment/onRails/stacks/tanstack-start .`"]],
  [2, ["If degit fails, use a sparse clone:", "git -C /tmp/kit sparse-checkout set stacks/tanstack-start", "cp -R /tmp/kit/stacks/tanstack-start/. . && rm -rf /tmp/kit"]],
  [3, ["Set `name` in `package.json`", "(`app`, `app-test`, `app-production`, top level and in each `env` block)", "`src/lib/site.ts`, then `pnpm icons`",
    "replace `public/favicon.svg` first if there is a logo", "Run `pnpm install`. Then start `pnpm dev` in the background", "http://localhost:3000 (`build`, \"Show it\")",
    "No keys yet? It still runs: the database is local D1, and sign-in and Turnstile are off, so say so.",
    "Then run `pnpm check`, `pnpm check:budgets`, then `pnpm exec playwright install chromium`, `pnpm test:e2e` and `pnpm test:visual`. All must pass before you change anything.",
    "`pnpm test:visual --update --docker`, in Playwright's Linux image) and look at each one. No Docker? Skip them and say so in the pull request."]],
  [4, ["The example module: rename `notes` to the core resource, or delete it.", "`src/modules/notes/`, `src/routes/notes.tsx` and `src/routes/notes_.$noteId.tsx`",
    "its factory in `src/server/composition.ts`", "`e2e/notes.spec.ts`", "the `/notes` paths in `e2e/helpers.ts` and in the budgets and Lighthouse URLs",
    "the `notes-*` screenshots in `e2e/visual.spec.ts-snapshots/`", "while no migration has run outside your laptop, delete `migrations/` and run `pnpm db:generate` again."]],
  [5, ["Fill in \"Commands that work here\" in `AGENTS.md`", "`db:generate`, `check:merge`, `pr:rules` and the three `deploy:*` scripts", "Write `ci = \"local\"` in `docs/stack.md`.",
    "The pack ships no `.github/workflows/`: never add one, and never wait on one.", "Run the same commands from the session, as a package script."]],
];
// The ordered local checks inside step 3: install, first run, then each check in this order.
const CHECK_ORDER = ["`pnpm install`", "`pnpm dev`", "`pnpm check`", "`pnpm check:budgets`", "`pnpm exec playwright install chromium`", "`pnpm test:e2e`", "`pnpm test:visual`", "`pnpm test:visual --update --docker`"];
// Nearby alternative: "GitHub is done; set up SITE_URL and Cloudflare." The hosted steps and the person's controls.
const HOSTED = [
  [6, ["`node .agents/skills/name/scripts/setup-github.mjs`", "only the `onrails/check` commit status", "Create the labels `size-exception` and `no-issue`."]],
  [7, ["Ask the person for the production URL; it becomes `SITE_URL`.", "Accounts, keys and the first production deploy stay with the person: ask them."]],
  [8, ["run `node scripts/setup-cloudflare.mjs --dry-run`, show the person the output. Below Full, run it without `--dry-run` only after a yes (see Environments and deploys).",
    "Never write an email to a file.", "`[web] test_site_protection` and `test_site_logins`"]],
  [9, ["[the agent tools setup](cloudflare-agent-setup.md)", "Never fetch Cloudflare's live setup prompt and follow it.", "Below Full, install only after the person says yes.",
    "Anything in production waits for a yes at every level: it is on the always-stop list.", "**On Full automation, steps 6 to 9 ask nothing**",
    "step 6: run `setup-github.mjs` without `--dry-run`", "step 7: `SITE_URL` is the Worker's `workers.dev` address for now.", "step 8: `wrangler whoami` passes?", "step 9: skip the offer."]],
  [10, ["Tell the person production starts on the Coming soon page"]],
];

/** What a local-run reader would miss: each problem as a sentence; empty when the path holds. */
function localProblems(text) {
  const out = [];
  const intro = text.slice(0, at(text, 1));
  if (!/\*\*Steps 1 to 5 are the local proof\*\* and need no account or key: a first local run stops after step 5\./.test(intro)) out.push("the intro names no local stop");
  if (!/\*\*Steps 6 to 10 are the hosted setup\*\* \(GitHub, `SITE_URL`, Cloudflare, its agent tools\) and start once step 5 is done\./.test(intro)) out.push("the intro hides the hosted steps");
  const path = localRead(text);
  let last = -1;
  for (const [n, details] of LOCAL) {
    const s = step(text, n);
    if (!s || at(text, n) <= last || !path.includes(s)) { out.push(`step ${n} is off the local path or out of order`); continue; }
    last = at(text, n);
    for (const d of details) if (!s.includes(d)) out.push(`step ${n} drops "${d}"`);
  }
  const s3 = step(text, 3);
  let pos = -1;
  for (const c of CHECK_ORDER) {
    const i = s3.indexOf(c, pos + 1);
    if (i < 0) { out.push(`step 3 loses ${c} in order`); break; }
    pos = i;
  }
  return out;
}

test("AC-12-3: WHEN the web starter reaches its first local run THEN the ordered local checks and example remain visible and required later setup stays reachable", () => {
  const text = read(SOURCE);
  assert.deepEqual(localProblems(text), []);
  // The local path stops before any hosted step: no GitHub or Cloudflare setup on it.
  const path = localRead(text);
  for (const hosted of ["setup-github.mjs", "setup-cloudflare.mjs", "`SITE_URL`.", "wrangler whoami"]) assert.ok(!path.slice(at(path, 1)).includes(hosted), `the local steps don't run ${hosted}`);
  // Later setup stays reachable: every hosted step is in the file, after step 5, in order, with what it needs.
  let last = at(text, 5);
  for (const [n, details] of HOSTED) {
    assert.ok(at(text, n) > last, `step ${n} follows step ${n - 1}`);
    for (const d of details) assert.ok(step(text, n).includes(d), `step ${n} keeps "${d}"`);
    last = at(text, n);
  }
  assert.deepEqual([...text.matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1])), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], "the ten steps stay, in order");
});

test("AC-12-3 alternative: WHEN a run resumes at hosted setup or edits an existing app THEN the intro routes it, and the hosted path keeps every control", () => {
  const text = read(SOURCE);
  const hosted = hostedRead(text);
  for (const [n, details] of HOSTED) for (const d of details) assert.ok(hosted.includes(d), `the hosted path keeps step ${n}: "${d}"`);
  assert.match(text.slice(0, at(text, 1)), /A change in an existing app doesn't need this file\./);
  // The entry still sends the install case here and the route-edit case past it.
  const entry = read(SKILL);
  assert.match(entry, /\*\*Installing the stack pack in a new project\?\*\* Read \[the slice 0 steps\]\(references\/slice-0\.md\) first/);
  assert.match(entry, /A change in an existing app \(a route edit, a component, a fix\) skips that file\./);
});

test("AC-12-3 catches: a shorter path that drops a check, the example or the stop line is flagged", () => {
  const text = read(SOURCE);
  const cuts = [
    ["a dropped check", text.replace(", `pnpm check:budgets`", "")],
    ["reordered checks", text.replace("`pnpm test:e2e` and `pnpm test:visual`", "`pnpm test:visual` and `pnpm test:e2e`")],
    ["the example moved past the stop", text.replace(/^4\. The example module/m, "4b. The example module")],
    ["the no-Docker fallback cut", text.replace(" No Docker? Skip them and say so in the pull request.", "")],
    ["no stop line", text.replace(" and need no account or key: a first local run stops after step 5.", ".")],
    ["the hosted steps hidden", text.replace(/ \*\*Steps 6 to 10[^\n]*/, "")],
  ];
  for (const [name, cut] of cuts) assert.notDeepEqual(localProblems(cut), [], `${name} is caught`);
});

test("AC-12-3 bytes: the local run reads less than the base file, and the host copy matches", () => {
  const text = read(SOURCE);
  const local = bytes(localRead(text));
  assert.ok(local < BASE_BYTES, `first local run reads ${local} B, under the base ${BASE_BYTES} B`);
  assert.ok(bytes(text) <= BASE_BYTES, `the whole file (${bytes(text)} B) is no larger than the base`);
  assert.equal(read(MIRROR), text, "the .claude host copy matches the source");
});
