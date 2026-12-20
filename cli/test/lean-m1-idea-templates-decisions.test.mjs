// #3093 slice 3 (M1): shorten the choice between a kickoff row and a later decision file.
//
// Task cost = the bytes of `idea`'s templates/decisions.md, which a PM or CTO session opens to record a decision. It is
// not loaded at startup, so startup bytes are unchanged (`node scripts/lean/context-size.mjs --json` measures that).
// The compact form must keep, explicitly: both citation forms (`decision <n>` for a kickoff row, `decision <issue>-<n>`
// for a later file), the sign-off for each, the origin values, and the replacement procedure. The complete example is a
// kickoff row superseded by a later file, both written exactly as the template prescribes, and the repo's own
// decision-signoff.mjs must accept it; the missing case drops one required part and must be caught.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { safeEnv } from "./helpers.mjs";
import { SCRIPTS, checkout, git } from "./pr-rules-fakes.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const TEMPLATE = "idea/templates/decisions.md";
// The template's UTF-8 bytes on aimain before this slice (db271163), the same in both trees.
const BYTES_BEFORE = 1383;

// What must stay explicit, grouped by what AC-12-3 names.
const REQUIRED = {
  "kickoff row and its citation": ["**Kickoff** (one session, before the build loop): add a row below, cited `decision <n>`."],
  "later file and its citation": [
    "**After kickoff,** never add a row: parallel PRs would clash on the number.",
    "Write `docs/decisions/<issue>-<n>.md`",
    "`<n>` counts from 1 within it",
    "cited `decision <issue>-<n>`",
    "`# Decision <id>`, then one line each for **Date**, **Decision**, **Options considered**, **Why** and **Originator**",
  ],
  "sign-off": [
    "The PM or CTO session that makes a decision records it at once and signs it off.",
    "Builders never decide or ask the owner: they ask the PM that dispatched them and wait.",
    "Its Originator cell ends with `· Signed off: PM <session>` or `· Signed off: CTO <session>`.",
    "last `- **Signed off:** PM <session>` or `- **Signed off:** CTO <session>`.",
  ],
  origin: [
    "**Originator** (`person`, `default` or `AI pick, not reviewed`)",
    "| person / default / AI / AI pick, approved at review / changed at review (labels: `idea`'s `references/grill.md`, \"Keep the record\") |",
  ],
  "replacement procedure": [
    "Never delete a row or file.",
    "To change a decision, write a new one saying `Replaces decision <id>` and leave the old one as it is.",
  ],
  table: [
    "| # | Date | Decision | Options considered | Why | Chosen or default | Originator |",
    "|---|---|---|---|---|---|---|",
  ],
};
const ALL = Object.values(REQUIRED).flat();

const read = (tree, rel) => readFileSync(join(REPO, tree, rel), "utf8");

/** UTF-8 bytes of a kit file, cross-checked against the file system. */
function bytes(tree, rel) {
  const path = join(REPO, tree, rel);
  const size = Buffer.byteLength(read(tree, rel), "utf8");
  assert.equal(size, statSync(path).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return size;
}

const missing = (text) => ALL.filter((line) => !text.includes(line));

/** The two sign-off forms the template prescribes, taken from its text so a reworded form is what gets tested. */
function forms(text) {
  const row = /Originator cell ends with `(· Signed off: PM <session>)`/.exec(text)?.[1];
  const file = /last `(- \*\*Signed off:\*\* PM <session>)`/.exec(text)?.[1];
  const header = text.split("\n").filter((l) => l.startsWith("| # |") || l.startsWith("|---"));
  return { row, file, header };
}

/** A throwaway repo: main has the checker and an empty table; the branch adds `files`. Returns the checker's result. */
function signoff(files) {
  const dir = checkout();
  git(dir, "branch", "-M", "main");
  copyFileSync(join(REPO, SCRIPTS, "decision-signoff.mjs"), join(dir, SCRIPTS, "decision-signoff.mjs"));
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "--allow-empty", "-m", "main");
  git(dir, "switch", "-q", "-c", "feat/9-x");
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "branch");
  return spawnSync(process.execPath, [join(dir, SCRIPTS, "decision-signoff.mjs"), "main", "HEAD"], { cwd: dir, encoding: "utf8", env: safeEnv() });
}

/** A kickoff row and a later file that supersedes it, both written as `text` prescribes. */
function chain(text, { fileSignOff = true } = {}) {
  const { row, file, header } = forms(text);
  assert.ok(row && file && header.length === 2, "the template names both sign-off forms and the table header");
  const kickoff = `# Decisions\n\n${header.join("\n")}\n| 1 | 2026-12-01 | Use D1. | D1; Postgres | Cheapest. | chosen | person ${row.replace("<session>", "session_01")} |\n`;
  const later = [
    "# Decision 9-1", "",
    "- **Date:** 2026-12-20",
    "- **Decision:** Replaces decision 1: use Postgres.",
    "- **Options considered:** D1; Postgres.",
    "- **Why:** Needs full-text search.",
    "- **Originator:** person",
    ...(fileSignOff ? [file.replace("<session>", "session_02")] : []),
  ].join("\n") + "\n";
  return { "docs/decisions.md": kickoff, "docs/decisions/9-1.md": later };
}

test("AC-12-3: both host copies are identical, keep every required part and are smaller than before", () => {
  const [a, b] = TREES.map((tree) => read(tree, TEMPLATE));
  assert.equal(a, b, "the .agents and .claude copies are byte-identical");
  for (const tree of TREES) {
    const text = read(tree, TEMPLATE);
    for (const [part, lines] of Object.entries(REQUIRED)) {
      for (const line of lines) assert.ok(text.includes(line), `${tree}: ${part} keeps "${line}"`);
    }
    const after = bytes(tree, TEMPLATE);
    assert.ok(after < BYTES_BEFORE, `${tree}: ${after} B < ${BYTES_BEFORE} B`);
  }
});

test("AC-12-3: a later decision superseding a kickoff choice, written as the template says, passes the sign-off check", () => {
  const r = signoff(chain(read(TREES[0], TEMPLATE)));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /1 added decision files and 1 added rows, each signed off by a PM or CTO/);
});

test("AC-12-3 catches: a later file missing its sign-off, a shorter template that drops a required part, or differing copies", () => {
  const r = signoff(chain(read(TREES[0], TEMPLATE), { fileSignOff: false }));
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /docs\/decisions\/9-1\.md: no `- \*\*Signed off:\*\* PM <session>`/);

  const text = read(TREES[0], TEMPLATE);
  const cuts = [
    ["the kickoff citation", text.replace(", cited `decision <n>`", "")],
    ["the later-file citation", text.replace(", cited `decision <issue>-<n>`", "")],
    ["the row sign-off", text.replace(" Its Originator cell ends with `· Signed off: PM <session>` or `· Signed off: CTO <session>`.", "")],
    ["the file sign-off", text.replace(", last `- **Signed off:** PM <session>` or `- **Signed off:** CTO <session>`", "")],
    ["the origin values", text.replace(" (`person`, `default` or `AI pick, not reviewed`)", "")],
    ["the replacement procedure", text.replace(" To change a decision, write a new one saying `Replaces decision <id>` and leave the old one as it is.", "")],
  ];
  for (const [name, cut] of cuts) {
    assert.ok(Buffer.byteLength(cut) < Buffer.byteLength(text), `dropping ${name} is shorter`);
    assert.notDeepEqual(missing(cut), [], `dropping ${name} is caught`);
  }
  const drifted = text.replace("leave the old one as it is", "keep the old one");
  assert.notEqual(drifted, read(TREES[1], TEMPLATE), "a differing host copy is caught by the identity check");
});
