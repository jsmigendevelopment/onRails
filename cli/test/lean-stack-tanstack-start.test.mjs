// Tests for #2628: stack-tanstack-start keeps a short trigger for the test and preview protection, plus the duties every
// run needs (who chooses, the commit, the headers agents send), and loads the full instructions from
// references/test-site-protection.md only when that protection is set up or changed. Both installed mirrors must
// resolve the reference, and the entry file keeps no second inline copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MIRRORS = [".agents/skills/stack-tanstack-start", ".claude/skills/stack-tanstack-start"];
const REFERENCE = "references/test-site-protection.md";
const read = (path) => readFileSync(join(ROOT, path), "utf8");
// The entry file's UTF-8 bytes on aimain before #2628, on both mirrors.
const BYTES_BEFORE = 72386;

// Lines only the full instructions hold: the three options, the logins, the flow, the Worker's check and the API.
const MOVED = [
  "| `--protect access` (recommended) | `--protect password` | `--protect none` |",
  "| `google` (recommended) | `google` | a Google Cloud OAuth client, Web application |",
  "- **The flow.** Run setup-cloudflare with the logins.",
  "- **Who may sign in** (any match is enough):",
  "- **Discord: not offered.**",
  "- **Changing it later.** Run again with the new logins or people.",
  "**The Worker checks Access's token too** (defence in depth, `src/lib/access-jwt.ts`",
  "How Access is set up, through the API",
  "Workers & Pages → the Worker → Access → Protect this Worker behind Access, All traffic.",
];

/** The `| \`references/...\` | Load when |` rows of a skill's References table. */
function referenceRows(skill) {
  const table = skill.slice(skill.indexOf("\n## References"));
  assert.ok(table.length > 1, "the skill has a References table");
  return [...table.matchAll(/^\| `(references\/[^`]+)` \| ([^|]+) \|$/gm)].map(([, file, when]) => ({ file, when }));
}

/** The References rows a task loads: the ones whose "Load when" text matches it. */
const loadedFor = (skill, task) => referenceRows(skill).filter((r) => task.test(r.when)).map((r) => r.file);

const PROTECTION_TASK = /setting up or changing the test and preview protection/i;
const MODULE_VIEW_TASK = /\b(module|view|component)s?\b/i;

test("AC-2628-1: WHEN the installed entry is inspected for setting up or changing test or preview protection THEN only that path loads the full instructions from a working reference", () => {
  for (const mirror of MIRRORS) {
    const skill = read(`${mirror}/SKILL.md`);
    const section = skill.slice(skill.indexOf("### Protecting the test and preview URLs"), skill.indexOf("### Protecting production with Access"));
    // The trigger and the duties every run needs stay inline.
    assert.ok(section.includes(`Load \`${REFERENCE}\` first`), `${mirror}: the section's trigger names the reference`);
    for (const kept of ["Below Full, ask the person which of three", "On Full, take `test_site_protection` from the profile, else the pick in step 8 of `references/slice-0.md`",
      "`SITE_PROTECTION` in `env.test.vars` (commit it)", "Agents checking a protected preview (the `qa` skill)",
      "The headers go only to the site's own origin, never to Clerk or another third party."]) {
      assert.ok(section.includes(kept), `${mirror}: keeps ${kept}`);
    }
    // The protection path resolves the reference; a module or view edit loads none of it.
    assert.deepEqual(loadedFor(skill, PROTECTION_TASK), [REFERENCE], `${mirror}: setting up or changing protection loads the reference`);
    assert.ok(!loadedFor(skill, MODULE_VIEW_TASK).includes(REFERENCE), `${mirror}: a module view edit doesn't load it`);
    const path = join(ROOT, mirror, REFERENCE);
    assert.ok(existsSync(path), `${mirror}: ${REFERENCE} exists`);
    const reference = readFileSync(path, "utf8");
    for (const line of MOVED) assert.ok(reference.includes(line), `${mirror}: the reference keeps ${line}`);
    // Its link back to the entry file resolves too.
    assert.ok(reference.includes("`../SKILL.md`") && existsSync(join(path, "..", "..", "SKILL.md")), `${mirror}: the reference links back`);
  }
});

test("AC-2628-1: WHEN the entry file is read THEN it holds no second inline copy and is smaller, on both mirrors", () => {
  const [master, copy] = MIRRORS.map((m) => read(`${m}/SKILL.md`));
  assert.ok(copy === master, "the mirrors are in sync: run node scripts/sync-skills.mjs");
  assert.ok(read(`${MIRRORS[1]}/${REFERENCE}`) === read(`${MIRRORS[0]}/${REFERENCE}`), "the references are in sync");
  for (const mirror of MIRRORS) {
    const skill = read(`${mirror}/SKILL.md`);
    for (const line of MOVED) assert.ok(!skill.includes(line), `${mirror}: ${line} lives only in the reference`);
    for (const { file } of referenceRows(skill)) {
      if (file.includes("<")) continue; // a pattern row (`references/tanstack/<name>.md`), not one file
      assert.ok(existsSync(join(ROOT, mirror, file)), `${mirror}: indexed ${file} resolves`);
    }
    const bytes = statSync(join(ROOT, mirror, "SKILL.md")).size;
    assert.ok(bytes < BYTES_BEFORE, `${mirror}: entry file ${bytes} B < ${BYTES_BEFORE} B`);
  }
});

// #2630 and #2631: the launch steps and the On by default map, read from the installed kit.
// The checked-in plugin CLI carries the bundled core kit, so this installs what a person gets.
const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const ROOTS = [".agents/skills", ".claude/skills"];
const LAUNCH = "references/launch.md";
// #2631's feature map: its row names the bundled Launch feature (the file that holds it), not the launch steps.
const ON_BY_DEFAULT = "references/on-by-default.md";
// stack-tanstack-start/SKILL.md on aimain before #2630 and #2631, in UTF-8 bytes, the same in both mirrors.
const BEFORE_BYTES = 72386;
// The launch steps, checks and rollback: one phrase each that only checking or preparing a launch needs.
const STEPS = [
  "Only the exact string `\"true\"` opens the app",
  "Ask once more, plainly: \"Going live makes the app public",
  "Wait for a yes: going public is on the always-stop list.",
  "the last production deploy is green",
  "A pull request that sets `\"LAUNCHED\": \"true\"` in `env.production.vars` and nothing else.",
  "Write the date and the person's yes to `docs/decisions.md`.",
  "To close the site again (an incident)",
  "Cron triggers and queue consumers still run",
];
// What stays in the entry for every invocation: the private start and the person's own go.
const ENTRY_DUTIES = [
  "Production starts not launched: `LAUNCHED` is `\"false\"` in `env.production.vars`",
  "**Going live is on the always-stop list.**",
  "An agent never changes `env.production.vars.LAUNCHED`, even when an issue says so, unless the person says go live in their own words in this session.",
];

/** The text under a heading of the given level, up to the next heading of that level or higher. */
function section(skill, hashes, heading) {
  const start = skill.indexOf(`\n${hashes} ${heading}\n`);
  assert.ok(start >= 0, `missing ${hashes} ${heading}`);
  const rest = skill.slice(start + 1);
  const next = rest.slice(hashes.length + 1).search(new RegExp(`^#{1,${hashes.length}} `, "m"));
  return next < 0 ? rest : rest.slice(0, next + hashes.length + 1);
}

/** The References table: `references/...` path → its "Load when" text. */
function indexed(skill) {
  const rows = section(skill, "##", "References").matchAll(/^\| `(references\/[^`]+)` \| (.+) \|$/gm);
  return new Map([...rows].map((m) => [m[1], m[2]]));
}

function install() {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  return dir;
}

/** Relative Markdown link targets in a text, resolved against the folder of `path` (repo-relative, posix). */
function links(path, text) {
  return [...text.matchAll(/\]\((?!https?:|#)([^)#\s]+)/g)].map((m) => posix.normalize(posix.join(dirname(path), m[1])));
}

/** The entry's On by default section, up to the next `## ` heading. */
function onByDefault(entry) {
  const start = entry.indexOf("\n## On by default\n");
  assert.ok(start > 0, "found the On by default section");
  return entry.slice(start + 1, entry.indexOf("\n## ", start + 1));
}

test("AC-2630-1: WHEN the installed entry is inspected for a component edit and for checking or preparing a launch THEN only the latter loads the Coming soon and going live instructions from a working reference", () => {
  const dir = install();
  const entries = [];
  for (const root of ROOTS) {
    const entryPath = `${dir}/${root}/stack-tanstack-start/SKILL.md`;
    const skill = readFileSync(entryPath, "utf8").replaceAll("\r\n", "\n");
    entries.push(readFileSync(entryPath));

    const rows = indexed(skill);
    // A `<name>` row is a pattern for the recipe an issue names, not one file.
    for (const path of [...rows.keys()].filter((p) => !p.includes("<"))) assert.ok(exists(dir, `${root}/stack-tanstack-start/${path}`), `${root}: indexed ${path} is installed`);
    assert.match(rows.get(LAUNCH) ?? "", /launch state.*preparing a launch/i, `${root}: the References row loads ${LAUNCH} for launch work`);
    for (const [path, when] of rows) {
      if (path === LAUNCH) continue;
      // The feature map lists "launch" among the bundled features it maps to files; it must not claim launch work.
      if (path === ON_BY_DEFAULT) assert.doesNotMatch(when, /launch state|preparing a launch|going live|closing the site/i, `${root}: ${path} is not loaded for launch work`);
      else assert.doesNotMatch(when, /launch/i, `${root}: ${path} is not loaded for launch work`);
    }

    // A component edit reads the code rules and routes; checking or preparing a launch reads Coming soon and going live.
    const launch = section(skill, "###", "Coming soon and going live");
    assert.match(launch, /Checking launch state, preparing a launch or closing the site again: load `references\/launch\.md` first\./);
    for (const heading of ["Code rules and checks", "Routes, search params and server data"]) {
      assert.ok(!section(skill, "##", heading).includes(LAUNCH), `${root}: a component edit (${heading}) never loads ${LAUNCH}`);
    }
    for (const duty of ENTRY_DUTIES) assert.ok(launch.includes(duty), `${root}: the entry keeps "${duty}"`);
    assert.match(skill, /Production starts on the "Coming soon" page\. Tell the person/, `${root}: slice 0 still says production starts private`);

    for (const phrase of STEPS) assert.ok(!skill.includes(phrase), `${root}: no second inline copy of "${phrase}"`);
    const ref = readFileSync(`${dir}/${root}/stack-tanstack-start/${LAUNCH}`, "utf8");
    for (const phrase of STEPS) assert.ok(ref.includes(phrase), `${root}: ${LAUNCH} keeps "${phrase}"`);
  }
  assert.deepEqual(entries[0], entries[1], "both mirrors install the same entry file");
  assert.ok(entries[0].length < BEFORE_BYTES, `entry file shrank: ${entries[0].length} B < ${BEFORE_BYTES} B`);
});

// #2631: the On by default feature map and e2e proof list load only when a bundled feature or its test coverage is
// inspected. Reads both mirrors of the installed kit.
test("AC-2631-1: WHEN the stack-tanstack-start entry is read for a route-parameter change and for inspecting bundled features or their test coverage THEN only the latter loads the full On by default map from a working reference", () => {
  const dir = install();
  for (const root of ROOTS) {
    const entryPath = `${root}/stack-tanstack-start/SKILL.md`;
    const reference = `${root}/stack-tanstack-start/${ON_BY_DEFAULT}`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const body = onByDefault(entry);
    // The inspecting path: the trigger links the reference, which is installed.
    const trigger = body.split("\n").find((l) => l.includes("Inspecting a bundled feature"));
    assert.ok(trigger, `${entryPath} keeps the inspection trigger`);
    assert.ok(links(entryPath, trigger).includes(reference), `${entryPath} links ${reference}`);
    assert.ok(exists(dir, reference), `${reference} is installed`);
    // The route-parameter path: its sentence links nothing and skips the file.
    const skip = trigger.split(". ").find((s) => s.includes("route parameter"));
    assert.ok(skip, `${entryPath} names the route-parameter case`);
    assert.match(skip, /skips that file/);
    assert.equal(links(entryPath, skip).length, 0, "the route-parameter sentence links nothing");
    // The References table loads it only for inspection.
    assert.match(entry, /^\| `references\/on-by-default\.md` \| Inspecting a bundled feature[^|]*Not for a change that touches none of them\. \|$/m);
    // The browser rule stays visible in the entry.
    assert.match(body, /^\*\*Browsers\.\*\* Playwright is the test runner and the gate\./m, `${entryPath} keeps the browser rule`);
    // No second inline copy: neither the map nor the proof list.
    assert.doesNotMatch(entry, /^\| Area \| What \| Where \|$/m, `${entryPath} has no inline feature map`);
    assert.doesNotMatch(entry, /What the e2e suite proves/, `${entryPath} has no inline proof list`);
    assert.ok(Buffer.byteLength(entry, "utf8") < BEFORE_BYTES, `${entryPath} is smaller than ${BEFORE_BYTES} B`);
    // The reference holds the full map and the proof list.
    const ref = readFileSync(`${dir}/${reference}`, "utf8");
    assert.match(ref, /^\| Area \| What \| Where \|$/m);
    for (const area of ["Headers", "CSP", "Limits", "Errors", "Env", "Sign-in", "Spam", "Launch", "Test site", "Bots", "SEO", "Speed", "Access", "Theme", "Quality"]) {
      assert.match(ref, new RegExp(`^\\| ${area} \\|`, "m"), `${reference} maps ${area}`);
    }
    assert.match(ref, /^What the e2e suite proves: `e2e\/api\.spec\.ts`/m);
    for (const spec of ["security", "seo", "a11y", "coming-soon", "site-gate", "access-check", "clerk-parties", "clerk-redirects", "clerk-native"]) {
      assert.ok(ref.includes(`\`e2e/${spec}.spec.ts\``), `${reference} lists e2e/${spec}.spec.ts`);
    }
    assert.match(ref, /The six previews run on ports 4173 to 4178/);
  }
});

// #2738 slice 3: the Change it safely checklist loads only when a builder changes pack configuration. Reads both mirrors
// of the installed kit.
const CHANGE = "references/change-it-safely.md";
// stack-tanstack-start/SKILL.md on aimain before #2738 slice 3, in UTF-8 bytes, the same in both mirrors.
const BEFORE_CHANGE_BYTES = 60196;
// One item per kind of change, each with the paired files or locations it must name.
const CHECKLIST = {
  budget: ["**A budget:** `scripts/budgets/check-budgets.ts`", "`pnpm check:budgets --json`"],
  header: ["change `SECURITY_HEADERS` and the `/*` block of `public/_headers` together", "Cloudflare joins them with a comma"],
  csp: ["**The CSP:** change `pageCsp()`", "To allow a third-party service, add its exact origin to `CSP_EXTRA`."],
  limit: ["**A limit:** `MAX_BODY_BYTES`", "`ratelimits` in `wrangler.jsonc`"],
  crawler: ["**The crawler policy:** `AI_TRAINING_CRAWLERS` in `src/lib/seo-files.ts`", "never Block"],
  openPath: ["`OPEN_PATHS` in `src/lib/open-paths.ts`", "Never open a page or `/api/v1`."],
  variable: ["**A variable:** add it to `src/lib/env-schema.ts`, `.env.example` and, for a secret, `src/env.d.ts`."],
  binding: ["add it at the top level and inside `env.test` and `env.production`", "never a second `\"vars\"` key", "Then rerun `setup-cloudflare`."],
};
// What the entry keeps for every change, display text included.
const KEPT = [
  "Build-time values are public; secrets are runtime only, set per environment.",
  "Never give a secret a `VITE_` name.",
  "`pnpm check` passes before you commit",
  "Never weaken a check, a budget or a rule to get green",
];

test("AC-12181918-1: WHEN a builder changes a budget, header, limit, crawler policy, open path, binding or variable THEN the installed skill points to the Change it safely checklist including the paired header files and binding locations", () => {
  const dir = install();
  for (const root of ROOTS) {
    const entryPath = `${root}/stack-tanstack-start/SKILL.md`;
    const reference = `${root}/stack-tanstack-start/${CHANGE}`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8").replaceAll("\r\n", "\n");
    const body = section(entry, "##", "Change it safely");
    // The trigger names every kind of change and links a reference that is installed.
    const trigger = body.split("\n").find((l) => l.startsWith("Changing a budget"));
    assert.ok(trigger, `${entryPath} keeps the Change it safely trigger`);
    for (const kind of ["a budget", "a security header", "a limit", "the crawler policy", "leaves open", "a variable", "a binding"]) {
      assert.ok(trigger.includes(kind), `${entryPath}: the trigger names ${kind}`);
    }
    const targets = links(entryPath, trigger);
    assert.ok(targets.includes(reference), `${entryPath} links ${reference}`);
    for (const t of links(entryPath, entry)) if (t.startsWith(`${root}/`)) assert.ok(exists(dir, t), `${entryPath}: link ${t} resolves`);
    assert.ok(exists(dir, reference), `${reference} is installed`);
    // The References table loads it for these changes.
    assert.match(indexed(entry).get(CHANGE) ?? "", /budget.*header.*limit.*crawler policy.*open path.*variable.*binding/i);
    // Every step is in the reference, none is missing.
    const ref = readFileSync(`${dir}/${reference}`, "utf8");
    for (const [kind, phrases] of Object.entries(CHECKLIST)) {
      for (const p of phrases) assert.ok(ref.includes(p), `${reference} (${kind}) keeps "${p}"`);
    }
  }
});

test("AC-12181918-2: WHEN the agent handles a feature change confined to display text THEN the default read omits the detailed walkthrough and retains all triggers, public versus private value rules and the checks that apply to every change", () => {
  const dir = install();
  const entries = [];
  for (const root of ROOTS) {
    const entryPath = `${root}/stack-tanstack-start/SKILL.md`;
    const raw = readFileSync(`${dir}/${entryPath}`);
    entries.push(raw);
    const entry = raw.toString("utf8").replaceAll("\r\n", "\n");
    const body = section(entry, "##", "Change it safely");
    // A display-text change is told to skip the file.
    assert.match(body, /A change confined to display text or a module's own code skips that file\./);
    for (const rule of KEPT) assert.ok(body.includes(rule), `${entryPath} keeps "${rule}"`);
    // No second inline copy of the detailed walkthrough.
    for (const phrases of Object.values(CHECKLIST)) {
      for (const p of phrases) assert.ok(!entry.includes(p), `${entryPath}: no inline copy of "${p}"`);
    }
    assert.ok(!entry.includes("Measured 2026-11-23: `/` 136.4 KB initial"), `${entryPath}: the budget measurements live only in the reference`);
  }
  assert.deepEqual(entries[0], entries[1], "both mirrors install the same entry file");
  assert.ok(entries[0].length < BEFORE_CHANGE_BYTES, `entry file shrank: ${entries[0].length} B < ${BEFORE_CHANGE_BYTES} B`);
});

// #2740 slice 4: the rules catalogue (what fails the build, and where) and the exception examples load only when a lint
// or check result is diagnosed or a code rule changes. Reads both mirrors of the installed kit.
const RULES = "references/code-rules.md";
// stack-tanstack-start/SKILL.md on aimain before #2740 slice 4, in UTF-8 bytes, the same in both mirrors.
const BEFORE_RULES_BYTES = 54572;
// The catalogue and the exception examples: phrases only diagnosing a check or changing a rule needs.
const CATALOGUE = [
  "**What fails the build, and where:**",
  "| Rule | Check | Where |",
  "`@eslint-community/eslint-comments/require-description`, `local/exception-needs-issue`",
  "| No bare TODO, FIXME, XXX or HACK: `TODO(#12): ...` | `local/todo-needs-issue` | `eslint-rules.js` |",
  "`better-tailwindcss/no-restricted-classes`",
  "// eslint-disable-next-line no-console -- the build prints its own summary (#42)",
  "// @ts-expect-error -- the SDK's type is wrong until v3 (#42)",
  "// TODO(#42): page the list once there are more than 100",
  "carries `-- migration-lint-allow <rule>: <reason> (#42)` in its SQL",
];
// What the entry keeps for every change: the trigger and the mandatory steps.
const RULES_KEPT = [
  "Never weaken a rule to get green: fix the code",
  "No bare TODO: write `TODO(#12): ...`.",
  "with the reason and an issue that tracks removing it",
  "`local/ssr-needs-reason`",
  "Never silence knip or jscpd with an ignore.",
];

test("AC-12182004-1: WHEN a worker reads stack-tanstack-start without the special task THEN its initial SKILL.md uses fewer bytes and omits the full walkthrough", () => {
  const dir = install();
  const entries = [];
  for (const root of ROOTS) {
    const entryPath = `${root}/stack-tanstack-start/SKILL.md`;
    const raw = readFileSync(`${dir}/${entryPath}`);
    entries.push(raw);
    const entry = raw.toString("utf8").replaceAll("\r\n", "\n");
    const body = section(entry, "##", "Code rules and checks");
    // The trigger stays, and routine code is told to skip the file.
    assert.match(body, /\*\*A lint or check result to diagnose, or a code rule, its config or an exception to change\?\*\* Load \[the rules catalogue\]\(references\/code-rules\.md\) first/);
    assert.match(body, /Routine code that passes `pnpm check` skips that file\./);
    for (const rule of RULES_KEPT) assert.ok(body.includes(rule), `${entryPath} keeps "${rule}"`);
    // No second inline copy: neither the table nor the exception examples.
    for (const p of CATALOGUE) assert.ok(!entry.includes(p), `${entryPath}: no inline copy of "${p}"`);
    assert.doesNotMatch(entry, /^```ts\n\/\/ eslint-disable-next-line/m, `${entryPath}: no inline exception example block`);
  }
  assert.deepEqual(entries[0], entries[1], "both mirrors install the same entry file");
  assert.ok(entries[0].length < BEFORE_RULES_BYTES, `entry file shrank: ${entries[0].length} B < ${BEFORE_RULES_BYTES} B`);
});

test("AC-12182004-2: WHEN diagnosing a lint result or changing a code rule THEN the entry point routes to readable instructions preserving the TODO issue syntax, migration exception and prohibition on weakening checks", () => {
  const dir = install();
  for (const root of ROOTS) {
    const entryPath = `${root}/stack-tanstack-start/SKILL.md`;
    const reference = `${root}/stack-tanstack-start/${RULES}`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8").replaceAll("\r\n", "\n");
    const body = section(entry, "##", "Code rules and checks");
    // The trigger links the reference, and every link in the entry resolves.
    const trigger = body.split("\n").find((l) => l.startsWith("**A lint or check result to diagnose"));
    assert.ok(trigger, `${entryPath} keeps the rules catalogue trigger`);
    assert.ok(links(entryPath, trigger).includes(reference), `${entryPath} links ${reference}`);
    for (const t of links(entryPath, entry)) if (t.startsWith(`${root}/`)) assert.ok(exists(dir, t), `${entryPath}: link ${t} resolves`);
    assert.ok(exists(dir, reference), `${reference} is installed`);
    // The References table loads it for a lint or check result and a rule change, not for routine code.
    assert.match(indexed(entry).get(RULES) ?? "", /^Diagnosing a lint or check result, or changing a code rule.*Not for routine code/);
    // The reference keeps the catalogue, the TODO syntax, the migration exception and the prohibition on weakening.
    const ref = readFileSync(`${dir}/${reference}`, "utf8");
    for (const p of CATALOGUE) assert.ok(ref.includes(p), `${reference} keeps "${p}"`);
    assert.ok(ref.includes("never weaken a rule, a check or a budget to get green"), `${reference} keeps the prohibition on weakening`);
    assert.ok(ref.includes("Never add a file to `knip.jsonc` or `.jscpd.json` ignores to silence a finding"), `${reference} keeps the ignore rule`);
    // The TODO syntax and the prohibition are also mandatory inline steps.
    assert.ok(body.includes("`TODO(#12): ...`") && body.includes("Never weaken a rule"), `${entryPath} keeps the TODO syntax and the prohibition inline`);
  }
});

// #2629: the Optional add-ons instructions load only when a pack extension is selected or applied. Reads both mirrors
// of the installed kit.
const ADDONS = "references/optional-add-ons.md";
// stack-tanstack-start/SKILL.md on aimain before #2629, in UTF-8 bytes, the same in both mirrors.
const BEFORE_ADDONS_BYTES = 51290;
// Each extension choice, its compatibility notes, its binding instructions and the add-on paths.
const ADDON_DETAILS = [
  "**Local-first with Dexie:**",
  "One owner per resource: never the same rows in TanStack Query and Dexie.",
  "Add client-made ids, `baseVersion` and tombstones to the server side when you do.",
  "**Prerendered marketing pages:** `prerender` in `tanstackStart()`",
  "give it a hash-based CSP built from the final HTML instead, in its own `_headers` rule",
  "**A static 404 for unknown URLs:** only once every page is prerendered (`not_found_handling: \"404-page\"`)",
  "**File uploads** to R2 through a server route, not a server function, with its own body cap (`r2-uploads` add-on).",
  "The add-ons in `stacks/tanstack-start-addons/` follow the environments: each binding goes in all three blocks",
  "`sentry` and `jobs` replace the pack's `src/server.ts` with one that wraps it, `beforeStart` first (so the guards still run)",
  "third-party origins go in `CSP_EXTRA`",
];

test("AC-2629-1: WHEN the installed stack-tanstack-start entry is inspected for a standard note edit and for selecting or applying a pack extension THEN only the latter path loads the full Optional add-ons instructions from a working reference", () => {
  const dir = install();
  const entries = [];
  for (const root of ROOTS) {
    const entryPath = `${root}/stack-tanstack-start/SKILL.md`;
    const reference = `${root}/stack-tanstack-start/${ADDONS}`;
    const raw = readFileSync(`${dir}/${entryPath}`);
    entries.push(raw);
    const entry = raw.toString("utf8").replaceAll("\r\n", "\n");
    const body = section(entry, "##", "Optional add-ons");
    // The extension path: the trigger links the reference, which is installed.
    const trigger = body.split("\n").find((l) => l.startsWith("**Selecting or applying a pack extension"));
    assert.ok(trigger, `${entryPath} keeps the add-ons trigger`);
    assert.ok(links(entryPath, trigger).includes(reference), `${entryPath} links ${reference}`);
    assert.ok(exists(dir, reference), `${reference} is installed`);
    for (const t of links(entryPath, entry)) if (t.startsWith(`${root}/`)) assert.ok(exists(dir, t), `${entryPath}: link ${t} resolves`);
    // The standard note edit path: its sentence links nothing and skips the file.
    const skip = trigger.split(". ").find((s) => s.includes("skips that file"));
    assert.ok(skip, `${entryPath} names the case that skips the reference`);
    assert.equal(links(entryPath, skip).length, 0, "the skip sentence links nothing");
    // The References table loads it only for selecting or applying an extension.
    assert.match(indexed(entry).get(ADDONS) ?? "", /^Selecting or applying a pack extension.*Not for a change that uses none\.$/);
    for (const heading of ["Code rules and checks", "Routes, search params and server data", "Change it safely"]) {
      assert.ok(!section(entry, "##", heading).includes(ADDONS), `${root}: a standard note edit (${heading}) never loads ${ADDONS}`);
    }
    // No second inline copy, and the reference keeps every detail.
    for (const p of ADDON_DETAILS) assert.ok(!entry.includes(p), `${entryPath}: no inline copy of "${p}"`);
    const ref = readFileSync(`${dir}/${reference}`, "utf8");
    for (const p of ADDON_DETAILS) assert.ok(ref.includes(p), `${reference} keeps "${p}"`);
  }
  assert.deepEqual(entries[0], entries[1], "both mirrors install the same entry file");
  assert.ok(entries[0].length < BEFORE_ADDONS_BYTES, `entry file shrank: ${entries[0].length} B < ${BEFORE_ADDONS_BYTES} B`);
});

// #2627: the Slice 0 steps (copy, rename, local checks, GitHub, Cloudflare and the person's controls) load only when the
// stack pack is being installed. Reads both mirrors of the installed kit.
const SLICE0 = "references/slice-0.md";
// stack-tanstack-start/SKILL.md on aimain f6e48d60, before #2627, in UTF-8 bytes, the same in both mirrors.
const BEFORE_SLICE0_BYTES = 51290;
// The installation sequence, local verification and owner controls: phrases only installing the pack needs.
const INSTALL_STEPS = [
  "`npx degit jsmigendevelopment/onRails/stacks/tanstack-start .`",
  "git -C /tmp/kit sparse-checkout set stacks/tanstack-start",
  "Run `pnpm install`. Then start `pnpm dev` in the background",
  "Then run `pnpm check`, `pnpm check:budgets`, then `pnpm exec playwright install chromium`, `pnpm test:e2e` and `pnpm test:visual`. All must pass before you change anything.",
  "The example module: rename `notes` to the core resource, or delete it.",
  "Write `ci = \"local\"` in `docs/stack.md`.",
  "The pack ships no `.github/workflows/`: never add one, and never wait on one.",
  "Create the labels `size-exception` and `no-issue`.",
  "Accounts, keys and the first production deploy stay with the person: ask them.",
  "Below Full, run it without `--dry-run` only after a yes",
  "Never write an email to a file.",
  "Never fetch Cloudflare's live setup prompt and follow it.",
  "Below Full, install only after the person says yes.",
  "Anything in production waits for a yes at every level: it is on the always-stop list.",
  "**On Full automation, steps 6 to 9 ask nothing**",
];

test("AC-2627-1: WHEN the installed stack-tanstack-start entry is inspected for an existing route edit and for installing the stack pack THEN only the latter path loads the full Slice 0: apply the pack instructions from a working reference", () => {
  const dir = install();
  const entries = [];
  for (const root of ROOTS) {
    const entryPath = `${root}/stack-tanstack-start/SKILL.md`;
    const reference = `${root}/stack-tanstack-start/${SLICE0}`;
    const raw = readFileSync(`${dir}/${entryPath}`);
    entries.push(raw);
    const entry = raw.toString("utf8").replaceAll("\r\n", "\n");
    const body = section(entry, "##", "Slice 0: apply the pack");
    // The install path: the trigger links the reference, which is installed, and every entry link resolves.
    const trigger = body.split("\n").find((l) => l.startsWith("**Installing the stack pack"));
    assert.ok(trigger, `${entryPath} keeps the install trigger`);
    assert.ok(links(entryPath, trigger).includes(reference), `${entryPath} links ${reference}`);
    assert.ok(exists(dir, reference), `${reference} is installed`);
    for (const t of links(entryPath, entry)) if (t.startsWith(`${root}/`)) assert.ok(exists(dir, t), `${entryPath}: link ${t} resolves`);
    // The route-edit path: its sentence skips the file and links nothing, and the routes section never names it.
    const skip = trigger.split(". ").find((s) => s.includes("route edit"));
    assert.ok(skip, `${entryPath} names the existing route edit case`);
    assert.match(skip, /skips that file/);
    assert.equal(links(entryPath, skip).length, 0, "the route-edit sentence links nothing");
    assert.ok(!section(entry, "##", "Routes, search params and server data").includes(SLICE0), `${entryPath}: a route edit never loads ${SLICE0}`);
    // Only the slice 0 row of the References table loads it for installing the pack.
    const rows = indexed(entry);
    assert.match(rows.get(SLICE0) ?? "", /^Installing the stack pack.*Not for a change in an existing app/);
    for (const [path, when] of rows) if (path !== SLICE0) assert.doesNotMatch(when, /installing the stack pack/i, `${entryPath}: ${path} is not loaded to install the pack`);
    // The unconditional duty stays in the entry: production starts private.
    assert.match(body, /Production starts on the "Coming soon" page\. Tell the person/, `${entryPath} keeps the Coming soon duty`);
    // No second inline copy; the reference keeps every step and its own links resolve.
    for (const p of INSTALL_STEPS) assert.ok(!entry.includes(p), `${entryPath}: no inline copy of "${p}"`);
    const ref = readFileSync(`${dir}/${reference}`, "utf8");
    for (const p of INSTALL_STEPS) assert.ok(ref.includes(p), `${reference} keeps "${p}"`);
    const steps = [...ref.matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1]));
    assert.deepEqual(steps, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], `${reference} keeps the ten steps in order`);
    for (const t of links(reference, ref)) assert.ok(exists(dir, t), `${reference}: link ${t} resolves`);
    // #2480's generator removals stay removed.
    assert.doesNotMatch(ref, /\bgenerators?\b|routes:generate|pnpm generate/, `${reference} brings back no code generator`);
  }
  assert.deepEqual(entries[0], entries[1], "both mirrors install the same entry file");
  assert.ok(entries[0].length < BEFORE_SLICE0_BYTES, `entry file shrank: ${entries[0].length} B < ${BEFORE_SLICE0_BYTES} B`);
});

// #2742 slice 2: the deployment gotchas (15, 22, 29, 30, 35 and 36) load only for deployment work: building or deploying
// an environment, testing a deployed URL or troubleshooting a preview. Reads both mirrors of the installed kit.
const DEPLOY = "references/deploy-gotchas.md";
// stack-tanstack-start/SKILL.md on aimain before #2742 slice 2, in UTF-8 bytes, the same in both mirrors.
const BEFORE_DEPLOY_BYTES = 38185;
// The six moved gotchas, one phrase each that only deployment work needs, under their original numbers.
const DEPLOY_GOTCHAS = {
  15: "15. Edit `wrangler.jsonc`, never `dist/server/wrangler.json`.",
  22: "22. `vite preview` serves JS uncompressed, so Lighthouse there overstates transfer and LCP.",
  29: "29. The environment is chosen at **build** time: `CLOUDFLARE_ENV=test pnpm build`, then `wrangler deploy`",
  30: "30. `wrangler d1 time-travel info` is remote-only and takes no `--remote`.",
  35: "35. `pnpm exec playwright test` with `BASE_URL` set skips the local web servers",
  36: "36. `vite preview` reads vars from `dist/server/wrangler.json`",
};
// The named details deployment work must still find: the build-time environment rule, deployed BASE_URL mode and the
// remote-only bookmark guidance.
const DEPLOY_DETAILS = [
  "which redirects later wrangler commands to the flattened config: pass `-c wrangler.jsonc` to D1 commands and `wrangler types`",
  "delete that file before `wrangler secret put --env`",
  "that is how the deploy scripts test a deployed URL. The rate-limit tests skip there",
  "Pass projects as `--project=desktop`: `--project desktop e2e/x.spec.ts` reads the file as a second project name.",
  "Its `--json` prints `{ bookmark, … }`; parse from the first `{`.",
];
const DEPLOY_TASK = /deploying an environment|deployed URL|troubleshooting a preview/i;

test("AC-12182012-1: WHEN a worker reads stack-tanstack-start without the special task THEN its initial SKILL.md uses fewer bytes and omits the full walkthrough", () => {
  const dir = install();
  const entries = [];
  for (const root of ROOTS) {
    const entryPath = `${root}/stack-tanstack-start/SKILL.md`;
    const raw = readFileSync(`${dir}/${entryPath}`);
    entries.push(raw);
    const entry = raw.toString("utf8").replaceAll("\r\n", "\n");
    const body = section(entry, "##", "Gotchas (checked 2026-11)");
    // The trigger stays, and work that deploys nothing is told to skip the file.
    assert.match(body, /^\*\*Building or deploying an environment, testing a deployed URL, or troubleshooting a preview\?\*\* Load \[the deployment gotchas\]\(references\/deploy-gotchas\.md\) first/m);
    assert.match(body, /Work that builds, deploys and tests nothing remote skips that file\./);
    // The other gotchas keep their numbers, so citations such as gotcha 19 still hold.
    for (const n of [14, 16, 19, 21, 23, 28, 31, 34, 37, 40]) assert.match(body, new RegExp(`^${n}\\. `, "m"), `${entryPath} keeps gotcha ${n}`);
    for (const n of Object.keys(DEPLOY_GOTCHAS)) assert.doesNotMatch(body, new RegExp(`^${n}\\. `, "m"), `${entryPath}: gotcha ${n} is not inline`);
    // No second inline copy of the moved text.
    for (const p of [...Object.values(DEPLOY_GOTCHAS), ...DEPLOY_DETAILS]) assert.ok(!entry.includes(p), `${entryPath}: no inline copy of "${p}"`);
  }
  assert.deepEqual(entries[0], entries[1], "both mirrors install the same entry file");
  assert.ok(entries[0].length < BEFORE_DEPLOY_BYTES, `entry file shrank: ${entries[0].length} B < ${BEFORE_DEPLOY_BYTES} B`);
});

test("AC-12182012-2: WHEN a task builds a deployment, runs a deployed test or troubleshoots preview THEN the entry point routes to readable instructions preserving the build-time environment rule, deployed BASE_URL mode and remote-only bookmark guidance", () => {
  const dir = install();
  const refs = [];
  for (const root of ROOTS) {
    const entryPath = `${root}/stack-tanstack-start/SKILL.md`;
    const reference = `${root}/stack-tanstack-start/${DEPLOY}`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8").replaceAll("\r\n", "\n");
    // The trigger links the reference, and every link in the entry resolves.
    const trigger = section(entry, "##", "Gotchas (checked 2026-11)").split("\n").find((l) => l.startsWith("**Building or deploying an environment"));
    assert.ok(trigger, `${entryPath} keeps the deployment trigger`);
    assert.ok(links(entryPath, trigger).includes(reference), `${entryPath} links ${reference}`);
    for (const t of links(entryPath, entry)) if (t.startsWith(`${root}/`)) assert.ok(exists(dir, t), `${entryPath}: link ${t} resolves`);
    assert.ok(exists(dir, reference), `${reference} is installed`);
    // The References table loads it for deployment work only; a module or view edit loads none of it.
    const rows = indexed(entry);
    assert.match(rows.get(DEPLOY) ?? "", DEPLOY_TASK, `${root}: the References row loads ${DEPLOY} for deployment work`);
    assert.match(rows.get(DEPLOY) ?? "", /Not for local code that deploys nothing\./);
    assert.ok(!loadedFor(entry, MODULE_VIEW_TASK).includes(DEPLOY), `${root}: a module view edit doesn't load it`);
    // The reference holds each moved gotcha under its number and the named details, and links back.
    const ref = readFileSync(`${dir}/${reference}`, "utf8");
    refs.push(ref);
    for (const [n, p] of Object.entries(DEPLOY_GOTCHAS)) assert.ok(ref.includes(p), `${reference} keeps gotcha ${n}`);
    for (const p of DEPLOY_DETAILS) assert.ok(ref.includes(p), `${reference} keeps "${p}"`);
    for (const t of links(reference, ref)) assert.ok(exists(dir, t), `${reference}: link ${t} resolves`);
    assert.ok(links(reference, ref).includes(entryPath), `${reference} links back to the entry`);
  }
  assert.equal(refs[0], refs[1], "both mirrors install the same reference");
});
