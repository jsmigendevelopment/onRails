// #2621: ask keeps a short "Setup step for you" trigger inline and loads the full template from
// references/setup-step.md only when the person must complete a step outside the repo. The test installs the kit a
// person gets and resolves both paths through the entry file's References table, in both installed mirrors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const MIRRORS = [".agents/skills", ".claude/skills"];
// The entry file's UTF-8 bytes on aimain before #2621 (5164c5c7), the same on both mirrors.
const BYTES_BEFORE = 30490;
const REF = "references/setup-step.md";

// The acceptance fixture: what each reply resolves to.
const FIXTURE = [
  { case: "ordinary progress reply", external: false, loads: [] },
  { case: "the person must complete an external step", external: true, loads: [REF] },
];

// The full template and its rules, in order: one-action steps, success signal, recovery and the private input route.
const TEMPLATE = [
  "Setup step for you · <what, in under 8 words> · about <N> minutes",
  "1. Open <exact link, to the page itself, not the home page>.",
  "2. Click <exact button or menu name>.",
  "4. Paste it into <exact file or prompt>. Never into this chat.",
  "When it worked: <what they'll see",
  "Stuck? <the one most likely problem and its fix>.",
  "Numbered steps, one action each.",
  "For a secret value, follow the `secrets` skill's checklist.",
  "**A key?** Do every step you can first",
];

// What every reply keeps inline: the trigger and the unconditional private input duty.
const INLINE = [
  "## Setup step for you",
  "Must the person act outside the repo?",
  "load `references/setup-step.md` now",
  "A secret value never goes into chat",
  'the "Setup step for you" when the person must act outside the repo',
];

/** The References table rows of an entry file, as [path, load when]. */
function references(entry) {
  const table = entry.slice(entry.indexOf("\n## References"));
  return [...table.matchAll(/^\| `([^`]+)` \| ([^|]+) \|$/gm)].map((m) => [m[1], m[2].trim()]);
}

/** The instructions a reply resolves to: the entry file plus each indexed file whose row is for an external step. */
function resolve(dir, root, external) {
  const entry = readFileSync(`${dir}/${root}/ask/SKILL.md`, "utf8");
  const rows = references(entry).filter(([, when]) => when.startsWith("The person must complete a step outside the repo"));
  const loads = external ? rows.map(([path]) => path) : [];
  for (const [path] of rows) assert.ok(exists(dir, `${root}/ask/${path}`), `${root}/ask indexes ${path}, which is installed`);
  const text = [entry, ...loads.map((path) => readFileSync(`${dir}/${root}/ask/${path}`, "utf8"))].join("\n");
  return { entry, loads, text };
}

test("AC-2621-1: WHEN the installed ask entry is inspected for an ordinary progress reply and for an external step THEN only the latter loads the full Setup step for you instructions from a working reference", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of MIRRORS) {
    for (const c of FIXTURE) {
      const { entry, loads, text } = resolve(dir, root, c.external);
      assert.deepEqual(loads, c.loads, `${root} · ${c.case}: the indexed files it loads`);
      for (const line of INLINE) assert.ok(entry.includes(line), `${root} · ${c.case}: the entry keeps ${line}`);
      // A second inline copy left in the entry file would reach every progress reply too.
      for (const line of TEMPLATE) assert.ok(!entry.includes(line), `${root}: ${line} is not in the entry file`);
      if (!c.external) continue;
      let at = -1;
      for (const line of TEMPLATE) {
        const next = text.indexOf(line, at + 1);
        assert.ok(next > at, `${root} · ${c.case}: ${line} is there, in order`);
        at = next;
      }
    }
    const entry = readFileSync(`${dir}/${root}/ask/SKILL.md`, "utf8");
    const after = Buffer.byteLength(entry, "utf8");
    assert.ok(after < BYTES_BEFORE, `${root}/ask/SKILL.md is smaller: ${BYTES_BEFORE} bytes before, ${after} after`);
  }
});
