// #3104 slice 4 (M1): two saved routes through `ask` for "explain why an ordinary ping was held", replayed with the
// existing reader scripts/lean/reference-cost.mjs against both skill trees. Synthetic loop logs, not measured sessions;
// no model call.
//
// Route explanation (the step that selects each file, current instructions on aimain). Both routes send one ordinary
// ⏳ decision ping (no `--critical`) to the person, whose recorded input is typing, so voice.md is skipped.
// - first.txt, the ping is eligible to send.
//   1. ask/SKILL.md: the entry. AGENTS.md sends every agent to its "Who you're working with" section first.
//   2. ask/references/exceptions.md: the entry's step 1, "**Before an owner request**, follow
//      `references/exceptions.md`", whose `request` steps 2 and 3 then use unchanged.
//   Step 3 runs notify.mjs, which prints `sent`. The entry's "Held or missing pings" loads notifications.md only when
//   it prints `held`, `batched` or `recorded`, or a ping never came, so no further reference is opened.
//   Step 0 only cites agent-rules.md for rule 16 and gives the search itself, so it is not a required read.
// - second.txt, the ping is held by a setting: `[notify] quiet_hours` in docs/profile.toml covers now, presence is not
//   `away`. notify.mjs prints `held` with reason "quiet hours".
//   1. ask/SKILL.md and 2. ask/references/exceptions.md: the same two reads (the cost both routes share).
//   3. ask/references/notifications.md: selected by the entry's "Held or missing pings" ("Load
//      `references/notifications.md` now"), because notify.mjs printed `held`. Its steps name the quiet-hours row and
//      when the ping goes out. That row lives in the project's docs/profile.toml, not a kit file, and the `automation`
//      pointer belongs to the ping-level row, which gives `recorded`, not `held`: neither is a required kit read.
// Both trees hold the same `ask` files, and the logs use paths the reader matches in either tree, so the data is reusable
// with either revision of the kit: the expected bytes come from the files on disk, not from constants.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/ask-notifications");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "ask/SKILL.md";
const EXCEPTIONS = "ask/references/exceptions.md";
const NOTIFICATIONS = "ask/references/notifications.md";
const ROUTES = { first: [ENTRY, EXCEPTIONS], second: [ENTRY, EXCEPTIONS, NOTIFICATIONS] };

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

/** The reader's ask row for a route that reads `files`, each once. */
function expected(tree, files) {
  const entry = bytes(tree, ENTRY);
  const refs = files.filter((f) => f !== ENTRY);
  return {
    entryReads: files.includes(ENTRY) ? 1 : 0,
    entryBytes: files.includes(ENTRY) ? entry : 0,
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

const section = (text, heading) => {
  const start = text.indexOf(`## ${heading}`);
  assert.notEqual(start, -1, `the entry has "${heading}"`);
  const end = text.indexOf("\n## ", start + 3);
  return text.slice(start, end === -1 ? undefined : end);
};

test("AC-12-4: the task-specific choices in both routes match the current source in each tree", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const notes = readFileSync(join(REPO, tree, NOTIFICATIONS), "utf8");
    const steps = section(entry, "Steps");
    assert.match(steps, /\*\*Before an owner request\*\*, follow `references\/exceptions\.md`/, `${tree}: step 1 selects exceptions.md for both routes`);
    assert.match(steps, /prints what it did: `sent`, `batched`, `held` or `recorded`/, `${tree}: step 3's output separates the routes`);
    const held = section(entry, "Held or missing pings");
    assert.match(held, /notify\.mjs printed `held`, `batched` or `recorded`/, `${tree}: only a held, batched or recorded ping needs the reference`);
    assert.match(held, /Load `references\/notifications\.md` now/, `${tree}: the entry selects notifications.md`);
    assert.match(notes, /\*\*Quiet hours\*\* \| `\[notify\] quiet_hours = "22:00-07:00"` in `docs\/profile\.toml`/, `${tree}: the holding setting is a project file, not a kit file`);
    assert.match(notes, /`held` is presence or quiet hours/, `${tree}: notifications.md explains a held ping`);
  }
  assert.deepEqual(readsIn(join(EXAMPLES, "first.txt")), ROUTES.first);
  assert.deepEqual(readsIn(join(EXAMPLES, "second.txt")), ROUTES.second);
});

test("AC-12-4: each saved route, replayed separately per skill tree, accounts for its entry and reference reads with zero unresolved paths", () => {
  for (const tree of TREES) {
    const shared = bytes(tree, ENTRY);
    for (const [name, files] of Object.entries(ROUTES)) {
      const r = replay(tree, join(EXAMPLES, `${name}.txt`));
      assert.equal(r.files, 1);
      assert.deepEqual(r.skills.ask, expected(tree, files), `${tree} ${name}`);
      assert.deepEqual(r.totals, r.skills.ask, `${tree} ${name}: only ask is read`);
      assert.equal(r.skills.ask.entryBytes, shared, `${tree} ${name}: both routes carry the same shared entry cost`);
    }
    const first = replay(tree, join(EXAMPLES, "first.txt")).skills.ask;
    const second = replay(tree, join(EXAMPLES, "second.txt")).skills.ask;
    assert.equal(first.referenceBytes, bytes(tree, EXCEPTIONS), `${tree}: both routes share exceptions.md`);
    assert.equal(second.referenceBytes - first.referenceBytes, bytes(tree, NOTIFICATIONS), `${tree}: the held route adds only notifications.md`);
  }
});

test("AC-12-4 catches: a held route omitting notifications.md, or charging its bytes as another entry read, does not match", () => {
  const dir = tmp("onrails-lean-notifications-");
  const omitted = join(dir, "omitted.txt");
  put(dir, "omitted.txt", "$ cat .agents/skills/ask/SKILL.md\n$ cat .agents/skills/ask/references/exceptions.md\n");
  // A notifications read logged as a second entry read: the reader dedupes it inside one call, so put it in its own call.
  const asEntry = join(dir, "as-entry.txt");
  put(dir, "as-entry.txt", "$ cat .agents/skills/ask/SKILL.md\n$ cat .agents/skills/ask/references/exceptions.md\n$ cat .agents/skills/ask/SKILL.md\n");
  for (const tree of TREES) {
    const want = expected(tree, ROUTES.second);
    const a = replay(tree, omitted).skills.ask;
    assert.notDeepEqual(a, want, `${tree}: omitting the required reference is caught`);
    assert.equal(a.referenceBytes, bytes(tree, EXCEPTIONS));
    const b = replay(tree, asEntry).skills.ask;
    assert.notDeepEqual(b, want, `${tree}: charging the reference as an entry read is caught`);
    assert.equal(b.entryBytes, 2 * bytes(tree, ENTRY));
  }
});
