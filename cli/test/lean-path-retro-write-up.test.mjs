// #3273 slice 3 (M1): two saved routes through `retro`, one still sorting findings and one writing up the settled
// actions, replayed with the existing reader scripts/lean/reference-cost.mjs against both skill trees. Synthetic loop
// logs, not measured sessions; no model call, and nothing the routes describe (gathering, filing, writing) is done.
//
// Route explanation (the step that selects each file, current instructions on aimain). Both routes are a `/retro` the
// person asked for directly, on one scope, with findings; no caller (`/back`, `/afk`, the sweep) is involved.
// - first.txt, sorting findings: the retro has its numbers and is at step 4, giving each finding an action, an owner,
//   a check and a link. Not every finding's action is set yet.
//   1. retro/SKILL.md: the entry, /retro. Steps 1-5 and Routing are all in this file. The commands it names
//      (retro-gather.mjs, edit-data.mjs, machine.mjs, retro-actions.mjs, insights.mjs) are commands, not kit reads, and
//      docs/state.md, docs/retros/ and docs/insights/ are project files.
//   The References table loads `references/write-up.md` only when "You reach step 6, with every finding's action and
//   every carried action's verdict set", and step 6 says "Once the actions are set, follow `references/write-up.md`".
//   Neither holds while findings are still being sorted, so the route ends at the entry. Its findings reuse an open
//   project issue or are tool flaws, so Routing selects neither the `issues` skill (a new project issue) nor
//   `references/kit-lesson.md` (slice 2's case); land-records.md is only for `/back` or a caller after return
//   (slice 4's case), and callers.md is only for deciding whether or when to start one (slice 1's case).
// - second.txt, writing up the settled actions: the same retro, after step 5, every action and verdict set.
//   1. retro/SKILL.md: the same entry, through the same steps.
//   2. retro/references/write-up.md: selected by step 6 and the References row above, now that both conditions hold.
//      Its own pointers are not kit reads the reader prices: templates/retro.md is a template, the rerun is the step 2
//      command, docs/state.md is a project file and the pull request is a sub-agent's job. Its step 5 skips step 7
//      for any caller but `/back`, so the route ends here.
// The routes differ by exactly write-up.md: the entry is the shared cost, and write-up.md is the signed difference.
// Both trees hold the same `retro` files, and the logs use paths the reader matches in either tree, so the data is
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
const EXAMPLES = join(REPO, "scripts/lean/examples/retro-write-up");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "retro/SKILL.md";
const WRITE_UP = "retro/references/write-up.md";
const ROUTES = { first: [ENTRY], second: [ENTRY, WRITE_UP] };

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
  const entry = bytes(tree, entryFile);
  return {
    entryReads: mine.includes(entryFile) ? 1 : 0,
    entryBytes: mine.includes(entryFile) ? entry : 0,
    referenceReads: refs.length,
    referenceBytes: refs.reduce((t, f) => t + bytes(tree, f), 0),
    unresolved: 0,
    loadWeighted: mine.length * entry,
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

test("AC-retro-3: the selection rule for write-up.md in both routes matches the current source in each tree", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const writeUp = readFileSync(join(REPO, tree, WRITE_UP), "utf8");
    const steps = section(entry, "Steps");
    // Step 4 sorts findings in the entry itself; Routing is in the same file.
    assert.match(steps, /4\. \*\*One action per finding\.\*\*/, `${tree}: step 4 sorts findings in the entry`);
    assert.match(steps, /Search this project's open issues first, and reuse one that fits: link it and add a comment\./, `${tree}: a reused issue files nothing new`);
    assert.match(section(entry, "Routing"), /\*\*A flaw in the tool\*\*[^\n]*no issue here\./, `${tree}: a tool finding needs no other skill`);
    // Step 6 and the References row select write-up.md only once the actions are set.
    assert.match(steps, /6\. \*\*Write it down\.\*\* Once the actions are set, follow `references\/write-up\.md`/, `${tree}: step 6 selects write-up.md`);
    assert.match(section(entry, "References"), /\| `references\/write-up\.md` \| You reach step 6, with every finding's action and every carried action's verdict set\. \|/, `${tree}: the row waits for settled actions`);
    // Step 7 and land-records.md are only for /back.
    assert.match(steps, /7\. \*\*Land the held records\*\*[^\n]*Only when `\/back` calls this skill[^\n]*Any other caller skips this step\./, `${tree}: step 7 is /back only`);
    // write-up.md reads at step 6 and hands off without another kit read for a direct /retro.
    assert.match(writeUp, /Read at step 6, once each finding has its action \(step 4\) and each carried action its verdict \(step 5\)\./, `${tree}: write-up.md is read at step 6`);
    assert.match(writeUp, /If `\/back` called this skill, go on to step 7\. Any other caller skips it\./, `${tree}: a direct /retro ends at write-up.md`);
    assert.doesNotMatch(writeUp, /references\//, `${tree}: write-up.md selects no other reference`);
  }
  assert.deepEqual(readsIn(join(EXAMPLES, "first.txt")), ROUTES.first);
  assert.deepEqual(readsIn(join(EXAMPLES, "second.txt")), ROUTES.second);
});

test("AC-retro-3: each saved route, replayed per skill tree, includes write-up.md only in the second, with totals equal to the files' UTF-8 sizes", () => {
  for (const tree of TREES) {
    const rows = {};
    for (const [name, files] of Object.entries(ROUTES)) {
      const r = replay(tree, join(EXAMPLES, `${name}.txt`));
      assert.equal(r.files, 1);
      assert.deepEqual(r.skills.retro, expected(tree, "retro", files), `${tree} ${name}: retro`);
      for (const [skill, row] of Object.entries(r.skills)) {
        if (skill !== "retro") assert.equal(row.entryReads + row.referenceReads + row.unresolved, 0, `${tree} ${name}: ${skill} is not read`);
      }
      assert.equal(r.totals.unresolved, 0, `${tree} ${name}: zero unresolved paths`);
      assert.equal(r.totals.entryReads, 1);
      assert.equal(r.totals.entryBytes + r.totals.referenceBytes, files.reduce((t, f) => t + bytes(tree, f), 0), `${tree} ${name}: the total is the sum of the files read`);
      rows[name] = r.totals;
    }
    assert.equal(rows.first.referenceReads, 0, `${tree}: sorting findings omits write-up.md`);
    assert.equal(rows.second.referenceReads, 1, `${tree}: writing up includes write-up.md`);
    const diff = rows.second.entryBytes + rows.second.referenceBytes - (rows.first.entryBytes + rows.first.referenceBytes);
    assert.equal(diff, bytes(tree, WRITE_UP), `${tree}: the signed difference is write-up.md's size`);
    assert.ok(diff > 0, `${tree}: writing up costs more than sorting`);
  }
});

test("AC-retro-3 catches: a write-up route skipping write-up.md, or counting only the entry, does not match", () => {
  const dir = tmp("onrails-lean-retro-write-up-");
  const skipped = join(dir, "skipped.txt");
  put(dir, "skipped.txt", "$ cat .agents/skills/retro/SKILL.md\n");
  // write-up.md logged as a second entry read: the reader dedupes it inside one call, so put it in its own call.
  const asEntry = join(dir, "as-entry.txt");
  put(dir, "as-entry.txt", "$ cat .agents/skills/retro/SKILL.md\n$ cat .agents/skills/retro/SKILL.md\n");
  for (const tree of TREES) {
    const want = expected(tree, "retro", ROUTES.second);
    const a = replay(tree, skipped).skills.retro;
    assert.notDeepEqual(a, want, `${tree}: skipping the conditional read is caught`);
    assert.equal(a.referenceBytes, 0);
    const b = replay(tree, asEntry).skills.retro;
    assert.notDeepEqual(b, want, `${tree}: counting only the entry is caught`);
    assert.equal(b.entryBytes, 2 * bytes(tree, ENTRY));
  }
});
