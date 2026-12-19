import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

// #2743 slice 2: the mobile module walkthrough moves from the stack-monorepo-expo entry to an on-demand reference.
// The checked-in plugin CLI carries the bundled core kit, so this installs what a person gets.
const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const ROOTS = [".agents/skills", ".claude/skills"];
const REF = "references/mobile-module.md";
// #2741 slice 3: the shared-contract recipe moves to an on-demand reference too.
const CONTRACT_REF = "references/contract.md";
// stack-monorepo-expo/SKILL.md on aimain before #2743, in UTF-8 bytes, the same in both mirrors.
const BEFORE_BYTES = 13789;
// The "Add a mobile module" block in that file (heading line through step 5), in UTF-8 bytes, without its final newline.
const BEFORE_SECTION_BYTES = 864;
// One phrase per step that only building a module needs: the long example must live in the reference only.
const STEPS = [
  "`src/modules/<f>/api/<f>-api.ts`: cache keys and the calls it makes through `ApiClient`.",
  "`hooks/use-<f>.ts`: TanStack Query hooks that take the client from `useApi()`. Mutations invalidate the module's keys.",
  "`ui/screens/<f>-screen.tsx` with loading, empty, error and data states",
  "A thin route in `src/app/` that renders the screen. Route tests go in `src/test/`, never in `src/app/`",
  "`renderWith(<Screen />, { api: fakeApi({ <r>: { list: jest.fn()... } }) })`",
  "Unfaked methods reject, so a stray call fails.",
];

// #2737 slice 2: the slice 0 walkthrough (fold-in, rename, first launch, boundary proof) loads only when a new
// workspace is being set up. The checked-in plugin CLI carries the bundled core kit, so this installs what a person
// gets and reads both mirrors there.

/** Relative Markdown link targets in a text, resolved against the folder of `path` (repo-relative, posix). */
function links(path, text) {
  return [...text.matchAll(/\]\((?!https?:|#)([^)#\s]+)/g)].map((m) => posix.normalize(posix.join(dirname(path), m[1])));
}

/** The text of a `## ` section, up to the next `## ` heading. */
function section(entry, heading) {
  const start = entry.indexOf(`\n## ${heading}\n`);
  assert.ok(start > 0, `found the ${heading} section`);
  const end = entry.indexOf("\n## ", start + 1);
  return entry.slice(start + 1, end < 0 ? undefined : end);
}

function install() {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  return dir;
}

test("AC-12182017-1: WHEN a worker reads stack-monorepo-expo without the special task THEN its initial SKILL.md uses fewer bytes and omits the full walkthrough", () => {
  const dir = install();
  const entries = [];
  for (const root of ROOTS) {
    const raw = readFileSync(`${dir}/${root}/stack-monorepo-expo/SKILL.md`);
    entries.push(raw);
    const skill = raw.toString("utf8").replaceAll("\r\n", "\n");
    const conventions = section(skill, "Conventions");
    // The trigger stays in Conventions.
    assert.match(conventions, /^\*\*Add a mobile module or its route:\*\* load \[`references\/mobile-module\.md`\]/m, `${root}: the trigger stays`);
    // No second inline copy of the walkthrough.
    for (const phrase of STEPS) assert.ok(!skill.includes(phrase), `${root}: no inline copy of "${phrase}"`);
    // What replaced the block costs less than the block did.
    const trigger = conventions.slice(conventions.indexOf("**Add a mobile module"), conventions.indexOf("\n\nA module never"));
    assert.ok(Buffer.byteLength(trigger, "utf8") < BEFORE_SECTION_BYTES / 2, `${root}: trigger ${Buffer.byteLength(trigger)} B is under half of ${BEFORE_SECTION_BYTES} B`);
  }
  assert.deepEqual(entries[0], entries[1], "both mirrors install the same entry file");
  assert.ok(entries[0].length < BEFORE_BYTES, `entry file shrank: ${entries[0].length} B < ${BEFORE_BYTES} B`);
});

test("AC-12182017-2: WHEN building a mobile module or its route THEN the entry point routes to readable instructions preserving the module hooks, thin route and fakeApi test seam", () => {
  const dir = install();
  for (const root of ROOTS) {
    const entryPath = `${root}/stack-monorepo-expo/SKILL.md`;
    const reference = `${root}/stack-monorepo-expo/${REF}`;
    const skill = readFileSync(`${dir}/${entryPath}`, "utf8").replaceAll("\r\n", "\n");
    // The trigger links an installed reference.
    const trigger = section(skill, "Conventions").split("\n").find((l) => l.startsWith("**Add a mobile module"));
    assert.ok(trigger, `${entryPath} keeps the trigger`);
    assert.ok(links(entryPath, trigger).includes(reference), `${entryPath} links ${reference}`);
    assert.ok(exists(dir, reference), `${reference} is installed`);
    // The mandatory steps stay visible in the entry.
    assert.match(trigger, /tests first with `fakeApi`/);
    assert.match(trigger, /hooks that take the client from `useApi\(\)`/);
    assert.match(trigger, /thin route in `src\/app\/` that only renders its screen, with route tests in `src\/test\/`/);
    assert.match(skill, /^A module never imports another module, and never imports `@clerk\/\*`\./m, `${entryPath} keeps the import rule`);
    // The References index loads it only for that work, and every indexed file is installed.
    const rows = [...section(skill, "References").matchAll(/^\| `(references\/[^`]+)` \| (.+) \|$/gm)];
    assert.deepEqual(rows.map((m) => m[1]), [REF, CONTRACT_REF, "references/slice-0.md"]);
    assert.match(rows[0][2], /mobile module or its route/);
    for (const [, path] of rows) assert.ok(exists(dir, `${root}/stack-monorepo-expo/${path}`), `${root}: indexed ${path} is installed`);
    // The reference holds the whole walkthrough.
    const ref = readFileSync(`${dir}/${reference}`, "utf8");
    for (const phrase of STEPS) assert.ok(ref.includes(phrase), `${reference} keeps "${phrase}"`);
  }
});


test("AC-12181912-1: WHEN a new workspace is being set up THEN the installed skill points to the workspace fold-in, rename, boundary proof and first launch sequence", () => {
  const dir = install();
  for (const root of ROOTS) {
    const entryPath = `${root}/stack-monorepo-expo/SKILL.md`;
    const reference = `${root}/stack-monorepo-expo/references/slice-0.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    // The trigger links the reference, and the link resolves to an installed file.
    const trigger = section(entry, "Slice 0: apply the pack").split("\n").find((l) => l.includes("Setting up a new workspace"));
    assert.ok(trigger, `${entryPath} keeps the new-workspace trigger`);
    assert.ok(links(entryPath, trigger).includes(reference), `${entryPath} links ${reference}`);
    for (const target of links(entryPath, entry)) assert.ok(exists(dir, target), `${entryPath} link ${target} resolves`);
    assert.match(entry, /^\| `references\/slice-0\.md` \| Setting up a new workspace[^|]*Not for a change in an existing workspace\. \|$/m);
    // The reference holds every step, in order, with the detail each one needs.
    const ref = readFileSync(`${dir}/${reference}`, "utf8");
    const steps = [
      ["copy", /^1\. In the new project folder:$/m, /npx degit jsmigendevelopment\/onRails\/stacks\/monorepo-expo \./],
      ["fold-in", /^2\. Fold the web pack in:/m, /"CLERK_NATIVE_APP_CLAIM": "<repo name, lowercase>"/],
      ["rename", /^3\. Rename:/m, /`ios\.bundleIdentifier`, `android\.package` in `apps\/mobile\/app\.json`/],
      ["first launch", /^4\. `pnpm install`\. Then show the person both apps/m, /`pnpm --filter mobile dev --go`/],
      ["boundary proof", /^5\. Prove the boundaries once:/m, /import '\.\.\/\.\.\/\.\.\/web\/src\/lib\/page'/],
      ["commands", /^6\. Fill in "Commands that work here"/m, /`ci = "local"`/],
      ["cloudflare", /^7\. This skill doesn't set up Cloudflare itself/m, /cloudflare-agent-setup\.md/],
      ["api routes", /^8\. The web pack needs `\/api\/v1` server routes/m, /packages\/contracts\/src\/routes\.ts/],
    ];
    let last = -1;
    for (const [name, heading, detail] of steps) {
      const at = ref.search(heading);
      assert.ok(at > last, `${reference} has the ${name} step, after the one before it`);
      assert.match(ref, detail, `${reference} keeps the ${name} detail`);
      last = at;
    }
  }
});

test("AC-12181912-2: WHEN the agent handles a mobile change in an existing workspace THEN the default read omits the walkthrough and keeps the check contract and the web versus mobile boundary", () => {
  const dir = install();
  for (const root of ROOTS) {
    const entryPath = `${root}/stack-monorepo-expo/SKILL.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    // The existing-workspace case is named and skips the file.
    const trigger = section(entry, "Slice 0: apply the pack");
    const skip = trigger.split(". ").find((s) => s.includes("existing workspace"));
    assert.ok(skip, `${entryPath} names the existing-workspace case`);
    assert.match(skip, /skips that file/);
    assert.equal(links(entryPath, skip).length, 0, "the existing-workspace sentence links nothing");
    // The check contract stays inline.
    const contract = section(entry, "Check contract");
    for (const cmd of ["check", "lint", "test:e2e", "test:e2e:mobile"]) {
      assert.match(contract, new RegExp(`^\\| \`${cmd}\``, "m"), `${entryPath} keeps the ${cmd} row`);
    }
    assert.match(contract, /pnpm check:merge/);
    // The web versus mobile boundary stays inline.
    const boundary = section(entry, "Web and mobile boundary");
    assert.match(boundary, /`apps\/mobile` never imports `apps\/web`/);
    assert.match(boundary, /`packages\/contracts` and `packages\/api-client`/);
    assert.match(boundary, /check-workspace-deps\.js/);
    assert.match(entry, /Contracts and the client stay platform-free/);
    assert.match(entry, /A module never imports another module/);
    // The walkthrough's details live only in the reference.
    assert.doesNotMatch(entry, /CLERK_NATIVE_APP_CLAIM/, `${entryPath} has no inline fold-in`);
    assert.doesNotMatch(entry, /web\/src\/lib\/page/, `${entryPath} has no inline boundary proof`);
    assert.doesNotMatch(entry, /npx degit/, `${entryPath} has no inline copy step`);
    assert.doesNotMatch(entry, /^\d\. Rename:/m, `${entryPath} has no inline rename`);
    assert.ok(Buffer.byteLength(entry, "utf8") < BEFORE_BYTES, `${entryPath} is smaller than ${BEFORE_BYTES} B`);
  }
});

// #2741 slice 3: stack-monorepo-expo keeps a short shared-contract trigger and the platform-free rule inline, and loads the
// recipe (the strict DTO, the route under API_PREFIX, the client method and their tests) from references/contract.md.
// Each path resolves through the entry file's References table, in both installed mirrors.
const SKILL = "stack-monorepo-expo";

// The acceptance fixture: what each read resolves to.
const CONTRACT_FIXTURE = [
  { case: "routine stack-monorepo-expo read", special: false, loads: [] },
  { case: "a resource changes the mobile and web contract", special: true, loads: [CONTRACT_REF] },
];

// The walkthrough the entry file no longer carries, and that the special case reaches through the reference, in order.
const CONTRACT_STEPS = [
  "1. `packages/contracts/src/<r>.ts`: `z.strictObject` bodies, a DTO schema with explicit fields (no owner id)",
  "2. Paths and methods in `routes.ts` under `API_PREFIX`.",
  "3. Export it from `index.ts`. Tests next to it: strictness, messages, limits.",
  "4. A method group in `packages/api-client/src/client.ts` that calls `request(schema, { ...route, path, query, body })`, and tests with a fake `fetch`",
  "5. The web routes and the mobile hooks follow",
];

// What every read keeps inline: the trigger and the mandatory steps.
const CONTRACT_INLINE = [
  "**Add a shared contract** (`<r>` is the resource), or a resource that changes what mobile and web send each other? Load `references/contract.md` now",
  "Contracts and the client stay platform-free: no React, React Native, Expo, Clerk or database imports",
  "**Add a mobile module or its route:**",
];

const fitsContract = (when) => when.startsWith("Adding a shared contract");

/** The References table rows of an entry file, as [path, load when]. */
function references(entry) {
  const table = entry.slice(entry.indexOf("\n## References"));
  return [...table.matchAll(/^\| `([^`]+)` \| ([^|]+) \|$/gm)].map((m) => [m[1], m[2].trim()]);
}

/** The instructions a read resolves to: the entry file plus each indexed file whose row fits, for the special case. */
function resolve(dir, root, special) {
  const folder = join(dir, root, SKILL);
  const entry = readFileSync(join(folder, "SKILL.md"), "utf8");
  const loads = special ? references(entry).filter(([, when]) => fitsContract(when)).map(([path]) => path) : [];
  for (const path of loads) assert.ok(existsSync(join(folder, path)), `${root}/${SKILL} indexes ${path}, which is installed`);
  const text = [entry, ...loads.map((path) => readFileSync(join(folder, path), "utf8"))].join("\n");
  return { entry, loads, text };
}

/** The `../` paths a file names, each resolved from the file's own folder. */
function relativeTargets(file) {
  return [...readFileSync(file, "utf8").matchAll(/`(\.\.\/[^`\s]+)`/g)].map((m) => join(dirname(file), m[1]));
}

test("AC-12182008-1: WHEN a worker reads stack-monorepo-expo without the special task THEN its initial SKILL.md uses fewer bytes and omits the full walkthrough", () => {
  const dir = install();
  for (const root of ROOTS) {
    const { entry, loads } = resolve(dir, root, false);
    assert.deepEqual(loads, [], `${root}: a routine read loads no reference`);
    const after = Buffer.byteLength(entry, "utf8");
    assert.ok(after < BEFORE_BYTES, `${root}/${SKILL}/SKILL.md is smaller: ${BEFORE_BYTES} bytes before, ${after} after`);
    for (const line of CONTRACT_INLINE) assert.ok(entry.includes(line), `${root}: the entry keeps ${line}`);
    for (const line of CONTRACT_STEPS) assert.ok(!entry.includes(line), `${root}: ${line} is not in the entry file`);
  }
});

test("AC-12182008-2: WHEN a resource changes the mobile and web contract THEN the entry point routes to readable instructions preserving the strict DTO, API_PREFIX and client method tests", () => {
  const dir = install();
  for (const root of ROOTS) {
    const entry = readFileSync(join(dir, root, SKILL, "SKILL.md"), "utf8");
    assert.deepEqual(references(entry).filter(([, when]) => fitsContract(when)).map(([path]) => path), [CONTRACT_REF], `${root}: ${CONTRACT_REF} is indexed once`);
    for (const c of CONTRACT_FIXTURE) {
      const { loads, text } = resolve(dir, root, c.special);
      assert.deepEqual(loads, c.loads, `${root} · ${c.case}: the indexed files it loads`);
      if (!c.special) continue;
      let at = -1;
      for (const line of CONTRACT_STEPS) {
        const next = text.indexOf(line, at + 1);
        assert.ok(next > at, `${root} · ${c.case}: ${line} is there, in order`);
        at = next;
      }
    }
    // Every path the reference names resolves in the installed kit: no dangling pointer.
    for (const target of relativeTargets(join(dir, root, SKILL, CONTRACT_REF))) assert.ok(existsSync(target), `${root}: ${target} resolves`);
  }
});
