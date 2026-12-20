// #3276 slice 3 (M1): two saved routes through `join`, from the same entry, replayed with the existing reader
// scripts/lean/reference-cost.mjs against both skill trees. Synthetic loop logs, not measured sessions; no model call.
//
// Route explanation (the step that selects each file, current instructions on aimain). Both routes are below Full, at
// Recommended, for a person whose recorded `input` is typing, with no ✗ preflight row and no kit copies.
// - first.txt, inventorying the repo (step 2, "Map it": the README, manifest, CI config and folder tree, into docs/map.md).
//   1. join/SKILL.md: the entry, /join.
//   2. join/references/automation-choice.md: selected by step 0 ("Open `references/automation-choice.md` now"), which
//      comes before step 1 reads anything. It is the short form of `automation`'s tables, so the automation entry is
//      not read (only a Custom pick asks its step 3).
//   Then steps 1 and 2 read only project files (README, manifest, CI config, the tree) and select no kit file. The voice
//   question runs `voice.mjs` (a script); `ask`'s references/voice.md is read only for voice or both, and `ask`'s
//   references/preflight.md only on a ✗ row. `preflight.mjs --mark-read` is a command.
// - second.txt, reaching the pre-build account check (step 9, "Keys and accounts", before any building).
//   1-2. The same entry and the same step 0 read: the routes are identical up to the end of step 2.
//   3. join/references/conventions.md: selected by step 4 ("Open `references/conventions.md` now and follow it"). The
//      comparison itself runs in a background sub-agent, so the kit guides it names (`guide/app-conventions.md`,
//      `guide/code-style.md`) are read there, not in this thread. Step 3's installs and checks are background too.
//   4. idea/references/grill.md: selected by step 6 ("Open `../idea/references/grill.md` and run its existing-project
//      topics"). The full grill is the default, so grill-auto.md is not read. Step 5's competitor scan is optional and
//      runs in the background through `research`.
//   Step 7 writes from `idea`'s templates/ (template files the reader does not price) and runs research-path.mjs and
//   `npx onrails signature` (commands). Step 8's references/kit-copies.md is read only when the kit left copies.
//   5. secrets/SKILL.md: selected by step 9 ("open `secrets` and `references/keys-and-accounts.md` now and follow
//      both"), named first. Its provider walkthroughs are under providers/, not references/, and depend on the app.
//   6. join/references/keys-and-accounts.md: selected by the same step 9 and its References row. It is read "with
//      `secrets` open", so it comes after the secrets entry. `routing`'s references/accounts.md is read only on a yes
//      to "more than one Claude or Codex account", so it is not required.
// The difference (second minus first) is conventions.md + grill.md + the secrets entry + keys-and-accounts.md: every
// step between the map and the account check that selects a kit file, and the account check's own two reads.
// Both trees hold the same `join`, `idea` and `secrets` files, and the logs use paths the reader matches in either tree,
// so the data is reusable with either revision of the kit: the expected bytes come from the files on disk, not constants.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/join-keys-and-accounts");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "join/SKILL.md";
const AUTOMATION_CHOICE = "join/references/automation-choice.md";
const CONVENTIONS = "join/references/conventions.md";
const GRILL = "idea/references/grill.md";
const SECRETS = "secrets/SKILL.md";
const KEYS = "join/references/keys-and-accounts.md";
const ROUTES = {
  first: [ENTRY, AUTOMATION_CHOICE],
  second: [ENTRY, AUTOMATION_CHOICE, CONVENTIONS, GRILL, SECRETS, KEYS],
};
const READ_SKILLS = ["join", "idea", "secrets"];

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

/** The reader's row for `skill` on a route that reads `files`, each once. */
function expected(tree, skill, files) {
  const entryFile = `${skill}/SKILL.md`;
  const mine = files.filter((f) => f.startsWith(`${skill}/`));
  const refs = mine.filter((f) => f !== entryFile);
  const hasEntry = mine.includes(entryFile);
  return {
    entryReads: hasEntry ? 1 : 0,
    entryBytes: hasEntry ? bytes(tree, entryFile) : 0,
    referenceReads: refs.length,
    referenceBytes: refs.reduce((t, f) => t + bytes(tree, f), 0),
    unresolved: 0,
    loadWeighted: mine.length ? mine.length * bytes(tree, entryFile) : 0,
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
  assert.notEqual(start, -1, `has "${heading}"`);
  const end = text.indexOf("\n## ", start + 3);
  return text.slice(start, end === -1 ? undefined : end);
};

/** Step `n` of join's numbered Steps list, up to the next step or the end of the section. */
const step = (steps, n) => {
  const start = steps.indexOf(`\n${n}. **`);
  assert.notEqual(start, -1, `has step ${n}`);
  const end = steps.indexOf(`\n${n + 1}. **`, start + 1);
  return steps.slice(start, end === -1 ? undefined : end);
};

const sum = (tree, files) => files.reduce((t, f) => t + bytes(tree, f), 0);

test("AC-join-3: the selections in both routes match the current source in each tree", () => {
  for (const tree of TREES) {
    const steps = section(readFileSync(join(REPO, tree, ENTRY), "utf8"), "Steps");
    const refs = section(readFileSync(join(REPO, tree, ENTRY), "utf8"), "References");
    // Shared by both routes: step 0 selects automation-choice.md before step 1 reads anything.
    assert.match(step(steps, 0), /Open `references\/automation-choice\.md` now/, `${tree}: step 0 selects automation-choice.md`);
    assert.match(readFileSync(join(REPO, tree, AUTOMATION_CHOICE), "utf8"), /Short form of `automation`'s "The four levels" and "The switches"\./, `${tree}: the automation entry is not needed`);
    assert.match(steps, /Voice or both\? Open `ask`'s `references\/voice\.md`/, `${tree}: voice.md is only for voice or both`);
    // first.txt stops at step 2: inventorying the repo reads project files only.
    assert.match(step(steps, 2), /\*\*Map it\.\*\* Read the README, any contributing guide, the package manifest, any CI config/, `${tree}: step 2 is the inventory`);
    assert.doesNotMatch(step(steps, 1) + step(steps, 2), /Open `|Load `/, `${tree}: steps 1 and 2 select no kit file`);
    // Their only kit path is a citation of preflight's rules, which the preflight line reads only on a ✗ row.
    assert.deepEqual((step(steps, 1) + step(steps, 2)).match(/[\w./-]*references\/[\w.-]+/g), ["../ask/references/preflight.md"], `${tree}: only the preflight citation`);
    assert.match(steps, /A `✗` row\? Follow `\.\.\/ask\/references\/preflight\.md`/, `${tree}: preflight.md is only on a ✗ row`);
    // second.txt continues: every step between the map and the account check that selects a kit file.
    assert.match(step(steps, 4), /Open `references\/conventions\.md` now and follow it/, `${tree}: step 4 selects conventions.md`);
    assert.match(readFileSync(join(REPO, tree, CONVENTIONS), "utf8"), /Run it in a background sub-agent/, `${tree}: the guides are read by the sub-agent`);
    assert.match(step(steps, 6), /Open `\.\.\/idea\/references\/grill\.md` and run its existing-project topics/, `${tree}: step 6 selects grill.md`);
    assert.match(readFileSync(join(REPO, tree, GRILL), "utf8"), /\*\*Full grill\*\* \(the default\)/, `${tree}: grill-auto.md is not the default`);
    assert.match(step(steps, 8), /Kit copies next to the person's files\? Open `references\/kit-copies\.md` now/, `${tree}: kit-copies.md is conditional`);
    // The pre-build account check: step 9 selects the secrets entry, then keys-and-accounts.md.
    const nine = step(steps, 9);
    assert.match(nine, /\*\*Keys and accounts\.\*\* Before any building, open `secrets` and `references\/keys-and-accounts\.md` now and follow both/, `${tree}: step 9 selects both, secrets first`);
    assert.match(refs, /\| `references\/keys-and-accounts\.md` \| Step 9: before any building, you check the keys and accounts\. \|/, `${tree}: the References row agrees`);
    assert.doesNotMatch(steps.slice(0, steps.indexOf("\n9. **")), /keys-and-accounts/, `${tree}: no earlier step selects keys-and-accounts.md`);
    const keys = readFileSync(join(REPO, tree, KEYS), "utf8");
    assert.match(keys, /Read at `join` step 9, before any building, with `secrets` open\./, `${tree}: it is read with secrets open`);
    assert.match(keys, /Ask once whether the person uses more than one Claude or Codex account[^\n]*On a yes,[^\n]*`routing`'s `references\/accounts\.md`/, `${tree}: accounts.md is only on a yes`);
  }
  assert.deepEqual(readsIn(join(EXAMPLES, "first.txt")), ROUTES.first);
  assert.deepEqual(readsIn(join(EXAMPLES, "second.txt")), ROUTES.second);
});

test("AC-join-3: each route, replayed per skill tree, matches the sum of actual UTF-8 file sizes with zero unresolved reads", () => {
  for (const tree of TREES) {
    const totals = {};
    for (const [name, files] of Object.entries(ROUTES)) {
      const r = replay(tree, join(EXAMPLES, `${name}.txt`));
      assert.equal(r.files, 1);
      for (const skill of READ_SKILLS) assert.deepEqual(r.skills[skill], expected(tree, skill, files), `${tree} ${name}: ${skill}`);
      for (const [skill, row] of Object.entries(r.skills)) {
        if (!READ_SKILLS.includes(skill)) assert.equal(row.entryReads + row.referenceReads + row.unresolved, 0, `${tree} ${name}: ${skill} is not read`);
      }
      assert.equal(r.totals.unresolved, 0, `${tree} ${name}: zero unresolved reads`);
      assert.equal(r.totals.entryBytes + r.totals.referenceBytes, sum(tree, files), `${tree} ${name}: the total is the sum of its files`);
      totals[name] = r.totals;
    }
    assert.equal(totals.first.entryReads, 1);
    assert.equal(totals.first.referenceReads, 1);
    assert.equal(totals.second.entryReads, 2, `${tree}: join and secrets entries`);
    assert.equal(totals.second.referenceReads, 4);
    // The signed difference, second minus first, is exactly the four files after the map, keys-and-accounts.md among them.
    const cost = (t) => t.entryBytes + t.referenceBytes;
    const diff = cost(totals.second) - cost(totals.first);
    assert.equal(diff, sum(tree, [CONVENTIONS, GRILL, SECRETS, KEYS]), `${tree}: the signed difference`);
    assert.ok(diff > 0, `${tree}: the account check costs more than the inventory`);
    assert.equal(totals.second.referenceBytes - totals.first.referenceBytes, sum(tree, [CONVENTIONS, GRILL, KEYS]), `${tree}: keys-and-accounts.md is charged as a reference`);
    assert.ok(ROUTES.second.includes(KEYS) && !ROUTES.first.includes(KEYS), "the second includes keys-and-accounts.md, the first omits it");
  }
});

test("AC-join-3 catches: skipping keys-and-accounts.md, or counting only the entry file, does not match", () => {
  const dir = tmp("onrails-lean-join-keys-");
  const skipped = join(dir, "skipped.txt");
  put(dir, "skipped.txt", ROUTES.second.filter((f) => f !== KEYS).map((f) => `$ cat .agents/skills/${f}\n`).join(""));
  const entryOnly = join(dir, "entry-only.txt");
  put(dir, "entry-only.txt", `$ cat .agents/skills/${ENTRY}\n`);
  for (const tree of TREES) {
    const want = expected(tree, "join", ROUTES.second);
    const a = replay(tree, skipped).skills.join;
    assert.notDeepEqual(a, want, `${tree}: skipping the conditional read is caught`);
    assert.equal(want.referenceBytes - a.referenceBytes, bytes(tree, KEYS));
    const b = replay(tree, entryOnly);
    assert.notDeepEqual(b.skills.join, want, `${tree}: counting only the entry file is caught`);
    assert.notEqual(b.totals.entryBytes + b.totals.referenceBytes, sum(tree, ROUTES.second));
    assert.notEqual(b.totals.entryBytes + b.totals.referenceBytes, sum(tree, ROUTES.first), `${tree}: even the inventory route needs its step 0 read`);
  }
});
