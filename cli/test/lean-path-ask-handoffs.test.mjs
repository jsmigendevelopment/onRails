// #3104 slice 1 (M1): two saved routes through `ask` for "deliver a handoff and check its receipt", replayed with the
// existing reader scripts/lean/reference-cost.mjs against both skill trees. Synthetic loop logs, not measured sessions;
// no model call.
//
// Route explanation (the step that selects each file, current instructions on aimain):
// - first.txt, the sender records a handoff.
//   1. ask/SKILL.md: the entry. AGENTS.md sends every agent to its "Who you're working with" section first.
//   2. ask/references/handoffs.md: selected by the entry's "Handoffs" section ("The format and both sides' steps are in
//      `references/handoffs.md`") and its References row ("You send work to another session, thread or account").
//      The route uses "The sender": mint the ID, write the record, schedule the follow-up, read the receipt at the
//      follow-up. Its other pointers are conditional and do not apply to an ordinary typed handoff: `voice.md` only for
//      dictated words, `coordinate` step 4 only for a coordinator's `Claimed by` builder brief, `docs/stack.md` only when
//      starting or handing on the loop. request-id.mjs and `gh label create` are commands, not kit reads.
// - second.txt, the receiver has to recover a missing receipt (the record has no `Got it ·` naming its ID yet).
//   1. ask/SKILL.md: the same entry.
//   2. ask/references/handoffs.md: selected by the same References row ("or you receive a brief from one"). The route
//      uses "The receiver" step 1: reply with a one-line receipt copying the ID and revision from the headline, because a
//      bare `Got it ·` proves nothing, and "The orphan sweep", which explains why the record is listed until a receipt
//      naming its ID and current revision arrives. The pointer to `coordinate` step 4 there is the launch's ledger row,
//      written by the sender's side, so it is not a required read for the receiver.
// The two routes differ in which handoffs.md sections apply, not in what they read: entry plus handoffs.md is the shared
// cost, and it is the whole cost of each route.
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
const EXAMPLES = join(REPO, "scripts/lean/examples/ask-handoffs");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "ask/SKILL.md";
const HANDOFFS = "ask/references/handoffs.md";
const ROUTES = { first: [ENTRY, HANDOFFS], second: [ENTRY, HANDOFFS] };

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

const section = (text, heading, level = "##") => {
  const start = text.indexOf(`${level} ${heading}`);
  assert.notEqual(start, -1, `has "${heading}"`);
  const end = text.indexOf(`\n${level} `, start + level.length + 1);
  return text.slice(start, end === -1 ? undefined : end);
};

test("AC-12-1: the task-specific choices in both routes match the current source in each tree", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const handoffs = readFileSync(join(REPO, tree, HANDOFFS), "utf8");
    // The entry selects handoffs.md for both sides of a handoff.
    assert.match(section(entry, "Handoffs"), /gets a one-line receipt/, `${tree}: a handoff carries a receipt`);
    assert.match(section(entry, "Handoffs"), /both sides' steps are in `references\/handoffs\.md`/, `${tree}: the entry selects handoffs.md`);
    assert.match(section(entry, "References"), /\| `references\/handoffs\.md` \| You send work to another session, thread or account, or you receive a brief from one\. \|/, `${tree}: one References row covers sender and receiver`);
    // first.txt: the sender records the handoff and schedules the receipt check; its other pointers are conditional.
    const sender = section(handoffs, "The sender");
    assert.match(sender, /\*\*Write it down\*\*/, `${tree}: the sender writes the record`);
    assert.match(sender, /request-id\.mjs handoff/, `${tree}: the ID comes from a command, not a kit read`);
    assert.match(sender, /\*\*Schedule the follow-up check\*\*/, `${tree}: the sender schedules the receipt check`);
    assert.match(sender, /A receipt that counts\?/, `${tree}: the follow-up checks the receipt`);
    assert.match(sender, /Dictated words stay as typed[^\n]*\(`voice\.md`\)/, `${tree}: voice.md is only for dictated words`);
    assert.match(sender, /The coordinator's `Claimed by` comment is the record for a builder brief \(`coordinate`, step 4\)/, `${tree}: coordinate is only for a builder brief`);
    // second.txt: the receiver recovers the missing receipt from the record's headline; nothing else is required.
    const receiver = section(handoffs, "The receiver");
    assert.match(receiver, /\*\*Reply with a receipt\*\* on the record before any work/, `${tree}: the receiver replies with a receipt first`);
    assert.match(receiver, /Copy the ID and revision from the record's headline/, `${tree}: the receipt is recovered from the record`);
    assert.match(receiver, /A bare `Got it ·` proves nothing/, `${tree}: a receipt without the ID does not count`);
    assert.match(receiver, /the launch's ledger row says `proof=receipt:<handoff-id>` \(`\.\.\/\.\.\/coordinate\/SKILL\.md`, step 4\)/, `${tree}: the coordinate pointer is the launch's ledger row, not a receiver step`);
    assert.match(section(handoffs, "The orphan sweep"), /only a receipt naming its ID and current revision, from its recipient, by its "check by" time counts/, `${tree}: a missing receipt keeps the record listed`);
  }
  assert.deepEqual(readsIn(join(EXAMPLES, "first.txt")), ROUTES.first);
  assert.deepEqual(readsIn(join(EXAMPLES, "second.txt")), ROUTES.second);
});

test("AC-12-1: each saved route, replayed separately per skill tree, accounts for its entry and reference reads with zero unresolved paths", () => {
  for (const tree of TREES) {
    const shared = bytes(tree, ENTRY) + bytes(tree, HANDOFFS);
    const rows = {};
    for (const [name, files] of Object.entries(ROUTES)) {
      const r = replay(tree, join(EXAMPLES, `${name}.txt`));
      assert.equal(r.files, 1);
      assert.deepEqual(r.skills.ask, expected(tree, files), `${tree} ${name}`);
      assert.deepEqual(r.totals, r.skills.ask, `${tree} ${name}: only ask is read`);
      assert.equal(r.skills.ask.entryBytes + r.skills.ask.referenceBytes, shared, `${tree} ${name}: entry plus handoffs.md is the whole cost`);
      rows[name] = r.skills.ask;
    }
    assert.deepEqual(rows.first, rows.second, `${tree}: both routes carry the same shared cost`);
    assert.equal(rows.second.referenceBytes, bytes(tree, HANDOFFS), `${tree}: handoffs.md is charged as a reference, not an entry read`);
  }
});

test("AC-12-1 catches: a route omitting handoffs.md, or charging its bytes as another entry read, does not match", () => {
  const dir = tmp("onrails-lean-handoffs-");
  const omitted = join(dir, "omitted.txt");
  put(dir, "omitted.txt", "$ cat .agents/skills/ask/SKILL.md\n");
  // A handoffs.md read logged as a second entry read: the reader dedupes it inside one call, so put it in its own call.
  const asEntry = join(dir, "as-entry.txt");
  put(dir, "as-entry.txt", "$ cat .agents/skills/ask/SKILL.md\n$ cat .agents/skills/ask/SKILL.md\n");
  for (const tree of TREES) {
    for (const name of Object.keys(ROUTES)) {
      const want = expected(tree, ROUTES[name]);
      const a = replay(tree, omitted).skills.ask;
      assert.notDeepEqual(a, want, `${tree} ${name}: omitting the required reference is caught`);
      assert.equal(a.referenceBytes, 0);
      const b = replay(tree, asEntry).skills.ask;
      assert.notDeepEqual(b, want, `${tree} ${name}: charging the reference as an entry read is caught`);
      assert.equal(b.entryBytes, 2 * bytes(tree, ENTRY));
    }
  }
});
