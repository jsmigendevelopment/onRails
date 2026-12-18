// #2741 (slice 3): stack-monorepo-expo keeps a short shared-contract trigger and the platform-free rule inline, and loads the
// recipe (the strict DTO, the route under API_PREFIX, the client method and their tests) from references/contract.md.
// The tests install the kit a person gets and resolve each path through the entry file's References table, in both
// installed mirrors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const MIRRORS = [".agents/skills", ".claude/skills"];
const SKILL = "stack-monorepo-expo";
// The entry file's UTF-8 bytes on aimain before #2741 (d595d40c), the same on both mirrors.
const BYTES_BEFORE = 13789;
const REF = "references/contract.md";

// The acceptance fixture: what each read resolves to.
const FIXTURE = [
  { case: "routine stack-monorepo-expo read", special: false, loads: [] },
  { case: "a resource changes the mobile and web contract", special: true, loads: [REF] },
];

// The walkthrough the entry file no longer carries: a copy left inline would reach every read.
const GONE = [
  "1. `packages/contracts/src/<r>.ts`: `z.strictObject` bodies, a DTO schema with explicit fields (no owner id)",
  "2. Paths and methods in `routes.ts` under `API_PREFIX`.",
  "3. Export it from `index.ts`. Tests next to it: strictness, messages, limits.",
  "4. A method group in `packages/api-client/src/client.ts` that calls `request(schema, { ...route, path, query, body })`, and tests with a fake `fetch`",
  "5. The web routes and the mobile hooks follow",
];

// What the special case reaches through the indexed reference, in its order.
const REACHED = [
  "1. `packages/contracts/src/<r>.ts`: `z.strictObject` bodies, a DTO schema with explicit fields (no owner id)",
  "2. Paths and methods in `routes.ts` under `API_PREFIX`.",
  "3. Export it from `index.ts`. Tests next to it: strictness, messages, limits.",
  "4. A method group in `packages/api-client/src/client.ts` that calls `request(schema, { ...route, path, query, body })`, and tests with a fake `fetch`",
  "5. The web routes and the mobile hooks follow",
];

// What every read keeps inline: the trigger and the mandatory steps.
const INLINE = [
  "**Add a shared contract** (`<r>` is the resource), or a resource that changes what mobile and web send each other? Load `references/contract.md` now",
  "Contracts and the client stay platform-free: no React, React Native, Expo, Clerk or database imports",
  "**Add a mobile module** (`<f>` is kebab-case):",
];

const fits = (when) => when.startsWith("Adding a shared contract");

/** The References table rows of an entry file, as [path, load when]. */
function references(entry) {
  const table = entry.slice(entry.indexOf("\n## References"));
  return [...table.matchAll(/^\| `([^`]+)` \| ([^|]+) \|$/gm)].map((m) => [m[1], m[2].trim()]);
}

function installed() {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  return dir;
}

/** The instructions a read resolves to: the entry file plus each indexed file whose row fits, for the special case. */
function resolve(dir, root, special) {
  const folder = join(dir, root, SKILL);
  const entry = readFileSync(join(folder, "SKILL.md"), "utf8");
  const loads = special ? references(entry).filter(([, when]) => fits(when)).map(([path]) => path) : [];
  for (const path of loads) assert.ok(existsSync(join(folder, path)), `${root}/${SKILL} indexes ${path}, which is installed`);
  const text = [entry, ...loads.map((path) => readFileSync(join(folder, path), "utf8"))].join("\n");
  return { entry, loads, text };
}

/** The `../` paths a file names, each resolved from the file's own folder. */
function relativeTargets(file) {
  return [...readFileSync(file, "utf8").matchAll(/`(\.\.\/[^`\s]+)`/g)].map((m) => join(dirname(file), m[1]));
}

test("AC-12182008-1: WHEN a worker reads stack-monorepo-expo without the special task THEN its initial SKILL.md uses fewer bytes and omits the full walkthrough", () => {
  const dir = installed();
  for (const root of MIRRORS) {
    const { entry, loads } = resolve(dir, root, false);
    assert.deepEqual(loads, [], `${root}: a routine read loads no reference`);
    const after = Buffer.byteLength(entry, "utf8");
    assert.ok(after < BYTES_BEFORE, `${root}/${SKILL}/SKILL.md is smaller: ${BYTES_BEFORE} bytes before, ${after} after`);
    for (const line of INLINE) assert.ok(entry.includes(line), `${root}: the entry keeps ${line}`);
    for (const line of GONE) assert.ok(!entry.includes(line), `${root}: ${line} is not in the entry file`);
  }
});

test("AC-12182008-2: WHEN a resource changes the mobile and web contract THEN the entry point routes to readable instructions preserving the strict DTO, API_PREFIX and client method tests", () => {
  const dir = installed();
  for (const root of MIRRORS) {
    const entry = readFileSync(join(dir, root, SKILL, "SKILL.md"), "utf8");
    assert.deepEqual(references(entry).filter(([, when]) => fits(when)).map(([path]) => path), [REF], `${root}: ${REF} is indexed once`);
    for (const c of FIXTURE) {
      const { loads, text } = resolve(dir, root, c.special);
      assert.deepEqual(loads, c.loads, `${root} · ${c.case}: the indexed files it loads`);
      if (!c.special) continue;
      let at = -1;
      for (const line of REACHED) {
        const next = text.indexOf(line, at + 1);
        assert.ok(next > at, `${root} · ${c.case}: ${line} is there, in order`);
        at = next;
      }
    }
    // Every path the reference names resolves in the installed kit: no dangling pointer.
    for (const target of relativeTargets(join(dir, root, SKILL, REF))) assert.ok(existsSync(target), `${root}: ${target} resolves`);
  }
});
