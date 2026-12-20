// #3200 slice 5 (M1): two saved routes through `idea`'s tech grill, replayed with the existing reader
// scripts/lean/reference-cost.mjs against both skill trees. Synthetic loop logs, not measured sessions; no model call.
//
// Route explanation (the step that selects each file, current instructions on aimain), at the Recommended level. Both
// routes pick the kickoff up at step 7, once the wireframes approval row is in docs/decisions.md (step 6's gate).
// - first.txt, the owner accepts the default web stack ("go with your picks"): a backend on Cloudflare Workers.
//   1. idea/SKILL.md: the entry, /idea.
//   2. idea/references/stack.md: selected by step 7, "Read [`references/stack.md`](references/stack.md)"; stack.md's
//      own "Where to start" says "`idea` step 7 reads it all". Step 3's "Backend on Workers" row and the default-picks
//      table give every recommendation, and the pick's pack row names `stack-tanstack-start`. "A pack exists for the
//      pick: say so, and slice 0 applies it", so the pack skill is not read at kickoff. Its `references/slice-0.md` is
//      named only "On Full" (test-site protection), not at Recommended.
// - second.txt, the owner supplied a stack preference: long-running imports on their own server, so the answer to "Will
//   it run on Cloudflare Workers?" is no.
//   1. idea/SKILL.md: the same entry.
//   2. idea/references/stack.md: selected by the same step 7. Step 3's "Backend not on Workers" row recommends a Go
//      backend with a TanStack Start frontend, and "No Go pack yet (#356): a Go pick takes the **No pack** path":
//      "slice 0 sets up the same things by hand". No pack skill is named, so none is read.
// Shared cost: idea/SKILL.md and stack.md are the whole cost of each route. The preference changes which rows of stack.md
// apply, not what the kickoff reads: a lighter or heavier stack choice costs the same kit bytes here.
// Neither route needs `automation`: step 7 keeps "the automation level from step 0, already on main since the first
// commit: keep it as it is". The other pointers are not kit reads: docs/stack.md, docs/architecture.md,
// docs/security-policy.md and docs/decisions.md are project files, templates/ are not priced by the reader, the Astro pack
// is a link, and research-lookup.mjs and setup-github.mjs are commands.
// Both trees hold the same `idea` files and the logs use paths the reader matches in either tree, so the data is
// reusable with either revision of the kit: the expected bytes come from the files on disk, not constants.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/idea-stack");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "idea/SKILL.md";
const STACK = "idea/references/stack.md";
const ROUTES = { first: [ENTRY, STACK], second: [ENTRY, STACK] };

/** Independent size: UTF-8 bytes of the file's text, cross-checked against the file system. */
function bytes(tree, rel) {
  const path = join(REPO, tree, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return size;
}

function replay(tree, log) {
  const out = spawnSync(process.execPath, [SCRIPT, "--json", "--skills", join(REPO, tree), log], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}

/** The reader's row for `idea` on a route that reads `files`, each once. */
function expected(tree, files) {
  const refs = files.filter((f) => f !== ENTRY);
  const entry = bytes(tree, ENTRY);
  return {
    entryReads: 1,
    entryBytes: entry,
    referenceReads: refs.length,
    referenceBytes: refs.reduce((t, f) => t + bytes(tree, f), 0),
    unresolved: 0,
    loadWeighted: files.length * entry,
  };
}

/** The kit files a saved log reads, in order, as "<skill>/<file>". */
function readsIn(log) {
  return readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => {
    const m = /^\$ cat \.agents\/skills\/(.+)$/.exec(line);
    assert.ok(m, `every line is a plain read of a public kit file: ${line}`);
    return m[1];
  });
}

const section = (text, heading, level = "##") => {
  const start = text.indexOf(`${level} ${heading}`);
  assert.notEqual(start, -1, `has "${heading}"`);
  const end = text.indexOf(`\n${level} `, start + level.length + 1);
  return text.slice(start, end === -1 ? undefined : end);
};

test("AC-12-5: the task-specific choices in both routes match the current source in each tree", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const stack = readFileSync(join(REPO, tree, STACK), "utf8");
    const steps = section(entry, "Steps");
    // Both routes: step 7 selects stack.md and reads it all; the level is already on main.
    assert.match(steps, /7\. \*\*Tech grill\.\*\* Read \[`references\/stack\.md`\]\(references\/stack\.md\)/, `${tree}: step 7 selects stack.md`);
    assert.match(steps, /plus the automation level from step 0, already on main since the first commit: keep it as it is\./, `${tree}: no automation read at step 7`);
    assert.match(stack, /`idea` step 7 reads it all\./, `${tree}: idea reads all of stack.md`);
    assert.match(stack, /Will it run on Cloudflare Workers\?/, `${tree}: the host question splits the routes`);
    // first.txt: the default web stack, with a pack that slice 0 applies later.
    assert.match(stack, /\| Backend on Workers \| \*\*TypeScript\*\*: Start server functions or a Workers API, with D1 \|/, `${tree}: the default backend row`);
    assert.match(section(stack, "Default picks for a web app"), /\| Framework \| TanStack Start \(React, TypeScript\) \|/, `${tree}: the default picks table`);
    assert.match(stack, /\| A web app \(TanStack Start on Cloudflare Workers\) \| \[`stack-tanstack-start`\]/, `${tree}: the default pick has a pack`);
    assert.match(stack, /- \*\*A pack exists for the pick:\*\* say so, and slice 0 applies it/, `${tree}: the pack skill is not read at kickoff`);
    assert.match(stack, /On Full, take what step 8 of `stack-tanstack-start`'s `references\/slice-0\.md` says for Full\./, `${tree}: slice-0.md is only for Full`);
    // second.txt: the owner's preference leads to Go off Workers and the no-pack path.
    assert.match(stack, /\| Backend not on Workers \| \*\*Go backend\*\* with a TypeScript web frontend \(TanStack Start\) that calls it \|/, `${tree}: the preference row`);
    assert.match(stack, /No Go pack yet \(#356\): a Go pick takes the \*\*No pack\*\* path in "Stack packs" below\./, `${tree}: Go has no pack`);
    assert.match(stack, /- \*\*No pack:\*\* slice 0 sets up the same things by hand/, `${tree}: the no-pack path reads nothing`);
  }
  assert.deepEqual(readsIn(join(EXAMPLES, "first.txt")), ROUTES.first);
  assert.deepEqual(readsIn(join(EXAMPLES, "second.txt")), ROUTES.second);
});

test("AC-12-5: each saved route, replayed separately per skill tree, accounts for its entry and reference reads with zero unresolved paths", () => {
  for (const tree of TREES) {
    const shared = bytes(tree, ENTRY) + bytes(tree, STACK);
    const rows = {};
    for (const [name, files] of Object.entries(ROUTES)) {
      const r = replay(tree, join(EXAMPLES, `${name}.txt`));
      assert.equal(r.files, 1);
      assert.deepEqual(r.skills.idea, expected(tree, files), `${tree} ${name}: idea`);
      for (const [skill, row] of Object.entries(r.skills)) {
        if (skill !== "idea") assert.equal(row.entryReads + row.referenceReads + row.unresolved, 0, `${tree} ${name}: ${skill} is not read`);
      }
      assert.equal(r.totals.unresolved, 0, `${tree} ${name}: zero unresolved paths`);
      assert.deepEqual([r.totals.entryReads, r.totals.referenceReads], [1, 1]);
      assert.equal(r.totals.entryBytes + r.totals.referenceBytes, shared, `${tree} ${name}: the two files are the whole cost`);
      rows[name] = r.totals;
    }
    assert.deepEqual(rows.first, rows.second, `${tree}: both routes carry the same shared cost`);
    assert.equal(rows.first.referenceBytes, bytes(tree, STACK), `${tree}: stack.md is charged as a reference, not an entry read`);
  }
});

test("AC-12-5 catches: a route omitting stack.md, or charging its bytes as another entry read, does not match", () => {
  const dir = tmp("onrails-lean-stack-");
  put(dir, "omitted.txt", "$ cat .agents/skills/idea/SKILL.md\n");
  // A stack.md read logged as a second entry read: the reader dedupes it inside one call, so put it in its own call.
  put(dir, "as-entry.txt", "$ cat .agents/skills/idea/SKILL.md\n$ cat .agents/skills/idea/SKILL.md\n");
  for (const tree of TREES) {
    for (const name of Object.keys(ROUTES)) {
      const want = expected(tree, ROUTES[name]);
      const a = replay(tree, join(dir, "omitted.txt")).skills.idea;
      assert.notDeepEqual(a, want, `${tree} ${name}: omitting the required reference is caught`);
      assert.equal(a.referenceBytes, 0);
      const b = replay(tree, join(dir, "as-entry.txt")).skills.idea;
      assert.notDeepEqual(b, want, `${tree} ${name}: charging the reference as an entry read is caught`);
      assert.equal(b.entryBytes, 2 * bytes(tree, ENTRY));
    }
  }
});
