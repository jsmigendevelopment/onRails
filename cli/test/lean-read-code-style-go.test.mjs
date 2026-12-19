// Tests for #3034 slice 4: guide/code-style-go.md opens with one lookup table, so a reader matching a Go suppression or
// a leftover print reads the lookup and that rule's section, not the whole page. The table splits what a tool checks
// from what `pr-review` checks by hand, every rule and example survives, and the build skill's copies match the master.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MASTER = "guide/code-style-go.md";
const COPIES = [".agents/skills/build/references/code-style-go.md", ".claude/skills/build/references/code-style-go.md"];
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");
// The whole page's UTF-8 bytes at f5881ead8b01 and on aimain before this slice: a reader had to read all of it, since
// the split between tools and review sat in the closing table.
const BYTES_BEFORE = 8836;

// The scenario: two findings a Go reviewer meets, each with the rule it belongs to and the words the route must reach.
const FINDINGS = [
  { finding: "//nolint", rule: 4, tool: /`nolintlint` \(a bare `\/\/nolint`, no reason\)/, byHand: /an `any` in a signature/,
    section: ["When one is truly unavoidable, it gets a reason and an issue number on the same line, and the reviewer flags it.",
      "Name the linter: `//nolint:funlen`, never a bare `//nolint`.", "//nolint:funlen // one table of routes, nothing to split. #512",
      "`nolintlint` runs with `require-explanation` and `require-specific`"] },
  { finding: "fmt.Print*", rule: 3, tool: /the compiler \(unused imports and variables\)/, byHand: /`fmt\.Print\*` and `log\.Print\*`/,
    section: ["`fmt.Print*` or `log.Print*` of any kind. Use the one logger, `internal/platform/logger`;",
      "nothing checks `fmt.Print*` or `log.Print*` yet, so `pr-review` checks them by hand",
      "s.log.InfoContext(ctx, \"note_created\", \"note_id\", note.ID)"] },
];

// Every rule's main instruction, kept word for word.
const KEPT = [
  "a TODO without an issue number (`// TODO(#42): ...`).", "commented-out code;",
  "No `any` or `interface{}` in the parameters or results of an exported function or type, and no `//nolint`.",
  "Warn at 300 lines a file. 500 is the hard cap. Keep functions under about 60 lines.",
  "Wrap with `%w`, never `%v` or `err.Error()`", "Test with `errors.Is` and `errors.As`, never on the message text.",
  "Check the error from `Close` there.", "Each exported name gets a one-line doc comment that starts with the name",
  "No `util`, `common`, `helpers` or `base`", "No `init()` that does work", "Group imports in three blocks",
  "No `time.Now()` in a service.", "only `main` calls `os.Getenv`", "The rules behind each are 10 to 18 in [app-conventions-go.md](app-conventions-go.md).",
  "Never loosen a lint rule to pass: that is a test weakened, and it gets the weakening review.",
  "The rest hold as written, and the web app follows the TypeScript page: 1, 2, 6 (the web app's UI), 7 (the `dependencies` skill has the Go commands), 8, 9, 10 and 13.",
];

/** The page before its first rule: title, scope and the lookup table. */
const head = (text) => text.slice(0, text.indexOf("\n## The rules\n") + 1);

/** One `### <n>.` section, heading to the next heading. */
function section(text, n) {
  const at = text.indexOf(`\n### ${n}. `);
  assert.ok(at > 0, `section ${n} exists`);
  const end = text.slice(at + 1).search(/\n#{2,3} /);
  return text.slice(at + 1, end < 0 ? text.length : at + 2 + end);
}

/** The lookup table's rows as {rule, finding, tool, byHand}. */
function rows(text) {
  const table = head(text).slice(head(text).indexOf("\n## What tools enforce\n"));
  assert.match(table, /^\| Rule \| Finding \| A tool can check \| By hand \|$/m, "the lookup has a tool column and a by-hand column");
  return [...table.matchAll(/^\| (\d+) \| (.+?) \| (.+?) \| (.+?) \|$/gm)].map(([, rule, finding, tool, byHand]) => ({ rule: Number(rule), finding, tool, byHand }));
}

test("AC-codestylego-1: WHEN matching a Go suppression or a leftover print to its rule THEN the lookup separates tool checks from manual checks and its section keeps the explanation requirement", () => {
  const master = read(MASTER);
  for (const copy of COPIES) assert.equal(read(copy), master, `${copy} matches ${MASTER}`);
  for (const path of [MASTER, ...COPIES]) {
    const text = read(path);
    const found = rows(text);
    assert.deepEqual(found.map((r) => r.rule), [3, 4, 5, 11, 12, 14, 15], `${path}: one lookup row per Go rule`);
    assert.match(head(text), /read only that rule's `### <n>\.` section/, `${path}: the lookup says to read one section`);
    assert.match(head(text), /"By hand" means no tool in the pack's picks checks that part yet, so `pr-review` does\./, `${path}: the lookup says who checks by hand`);
    for (const f of FINDINGS) {
      const row = found.find((r) => r.finding.includes(`\`${f.finding}`));
      assert.equal(row?.rule, f.rule, `${path}: ${f.finding} routes to rule ${f.rule}`);
      assert.match(row.tool, f.tool, `${path}: rule ${f.rule} names its tool check`);
      assert.match(row.byHand, f.byHand, `${path}: rule ${f.rule} names its manual check`);
      const body = section(text, f.rule);
      for (const line of f.section) assert.ok(body.includes(line), `${path}: rule ${f.rule} keeps ${line}`);
      assert.match(body, /^\*\*Kept by:\*\* /m, `${path}: rule ${f.rule} says what keeps it`);
    }
    for (const r of found.filter((r) => [11, 12].includes(r.rule))) assert.equal(r.byHand, "all of it", `${path}: rule ${r.rule} is all by hand`);
    for (const kept of KEPT) assert.ok(text.includes(kept), `${path}: keeps ${kept}`);
    for (const [, target] of text.matchAll(/\]\(([^)#]+\.md)\)/g)) {
      assert.ok(existsSync(join(ROOT, dirname(path), target)), `${path}: link ${target} resolves`);
    }
  }
});

test("AC-codestylego-2 support: WHEN the scenario follows the lookup THEN it reads fewer UTF-8 bytes than the whole page did before", () => {
  const text = read(MASTER);
  assert.ok(!head(text).includes("\n### "), "the lookup sits before every rule section");
  const route = head(text) + FINDINGS.map((f) => section(text, f.rule)).join("");
  assert.ok(bytes(route) < BYTES_BEFORE, `the route is ${bytes(route)} B, the old full read ${BYTES_BEFORE} B`);
  assert.ok(bytes(route) < bytes(text), "the route reads less than the whole page");
});
