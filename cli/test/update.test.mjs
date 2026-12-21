import { test } from "node:test";
import assert from "node:assert/strict";
import { init } from "../src/init.mjs";
import { update } from "../src/update.mjs";
import { readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { unresolvedNewProblems } from "../../.agents/skills/coordinate/scripts/pr-rules.mjs";
import { spawnSync } from "./child.mjs";
import { exists, logger, makeKit, put, read, tmp } from "./helpers.mjs";
import { patchedFile, rules } from "./pr-rules-fakes.mjs";

const v1 = {
  "AGENTS.md": "rules v1\n",
  "keep.md": "same in both\n",
  "untouched.md": "old\n",
  "edited.md": "old\n",
  "gone.md": "removed in v2\n",
  "gone-edited.md": "removed in v2\n",
};
const v2 = {
  "AGENTS.md": "rules v2\n",
  "keep.md": "same in both\n",
  "untouched.md": "new\n",
  "edited.md": "new\n",
  "added/new.md": "brand new\n",
};

function installed() {
  const dir = tmp();
  init(dir, { kitDir: makeKit("0.1.0", v1), log: logger() });
  put(dir, "edited.md", "my edit\n");
  put(dir, "gone-edited.md", "my edit\n");
  return { dir, kitDir: makeKit("0.2.0", v2) };
}

test("update replaces unchanged files, keeps edits, adds new, deletes removed", async () => {
  const { dir, kitDir } = installed();
  const log = logger();
  assert.equal(await update(dir, { kitDir, log }), 0);

  assert.equal(read(dir, "untouched.md"), "new\n");
  assert.equal(read(dir, "AGENTS.md"), "rules v2\n");
  assert.equal(read(dir, "edited.md"), "my edit\n");
  assert.equal(read(dir, "edited.md.onrails-new"), "new\n");
  assert.equal(read(dir, "added/new.md"), "brand new\n");
  assert.ok(!exists(dir, "gone.md"));
  assert.equal(read(dir, "gone-edited.md"), "my edit\n");
  assert.match(log.text(), /edited\.md\.onrails-new/);
  assert.match(log.text(), /keep \(removed from the kit, but you changed it\) gone-edited\.md/);

  const manifest = JSON.parse(read(dir, ".onrails.json"));
  assert.equal(manifest.kitVersion, "0.2.0");
  assert.deepEqual(Object.keys(manifest.files).sort(), ["AGENTS.md", "added/new.md", "edited.md", "keep.md", "untouched.md"]);

  // The edit still counts as the person's on the next update: no new .onrails-new noise.
  const again = logger();
  await update(dir, { kitDir, log: again });
  assert.equal(read(dir, "edited.md"), "my edit\n");
  assert.match(again.text(), /unchanged/);
  assert.doesNotMatch(again.text(), /onrails-new/);
});

test("update --dry-run prints the plan and changes nothing", async () => {
  const { dir, kitDir } = installed();
  const before = read(dir, ".onrails.json");
  const log = logger();
  assert.equal(await update(dir, { kitDir, dryRun: true, log }), 0);
  assert.match(log.text(), /dry run/);
  assert.match(log.text(), /update untouched\.md/);
  assert.match(log.text(), /delete \(removed from the kit\) gone\.md/);
  assert.equal(read(dir, "untouched.md"), "old\n");
  assert.ok(exists(dir, "gone.md"));
  assert.ok(!exists(dir, "added/new.md"));
  assert.ok(!exists(dir, "edited.md.onrails-new"));
  assert.equal(read(dir, ".onrails.json"), before);
});

test("update keeps the person's AGENTS.md and refreshes AGENTS.onrails.md", async () => {
  const dir = tmp();
  put(dir, "AGENTS.md", "ours\n");
  init(dir, { kitDir: makeKit("0.1.0", v1), log: logger() });
  const log = logger();
  await update(dir, { kitDir: makeKit("0.2.0", v2), log });
  assert.equal(read(dir, "AGENTS.md"), "ours\n");
  assert.equal(read(dir, "AGENTS.onrails.md"), "rules v2\n");
  assert.match(log.text(), /\/join/);
});

test("update without an install says to run init", async () => {
  const log = logger();
  assert.equal(await update(tmp(), { kitDir: makeKit("0.2.0", v2), log }), 1);
  assert.match(log.text(), /init/);
});

// #143 item 5: update flags a repo on Full that's on a kit from before the Full override, and says this
// update brings it in.
test("AC-143-4: update says a repo on Full with a kit older than 0.7.0 needs this update", async () => {
  const dir = tmp();
  init(dir, { kitDir: makeKit("0.5.3", v1), log: logger() });
  put(dir, "docs/stack.md", "## Automation level\n\n- **Level:** full\n");
  const log = logger();
  assert.equal(await update(dir, { kitDir: makeKit("0.7.0", v2), dryRun: true, log }), 0);
  assert.match(log.text(), /Full automation on kit v0\.5\.3: kits before v0\.7\.0 still stop for gates that Full and your decisions lift\. This update brings v0\.7\.0\./);

  const recommended = tmp();
  init(recommended, { kitDir: makeKit("0.5.3", v1), log: logger() });
  const quiet = logger();
  await update(recommended, { kitDir: makeKit("0.7.0", v2), dryRun: true, log: quiet });
  assert.doesNotMatch(quiet.text(), /Full automation on kit/);
});

// #3964: an update that keeps an edited provider and offers the kit's as .mjs.onrails-new can install a new caller
// that needs the new provider. The PR check refuses the diff until the copy is merged and removed.
const PROVIDER = "skills/demo/scripts/provider.mjs";
const CALLER = "skills/demo/scripts/caller.mjs";
const trees = (files) => Object.fromEntries([".agents", ".claude"].flatMap((tree) => Object.entries(files).map(([p, t]) => [`${tree}/${p}`, t])));
const providerV1 = 'export const greet = () => "hi";\n';
const providerV2 = 'export const greet = () => "hi";\nexport const shout = (s) => s.toUpperCase();\n';
const callerV2 = 'import { greet, shout } from "./provider.mjs";\nconsole.log(shout(greet()));\n';
const localEdit = 'export const greet = () => "hello";\n';

/** Every file under `dir` as { "/" path: text }. */
function snapshot(dir, at = "") {
  const out = {};
  for (const entry of readdirSync(join(dir, at), { withFileTypes: true })) {
    const path = at ? `${at}/${entry.name}` : entry.name;
    if (entry.isDirectory()) Object.assign(out, snapshot(dir, path));
    else out[path] = readFileSync(join(dir, path), "utf8");
  }
  return out;
}

/** GitHub's file list for the change from `before` to `after`, each entry with a complete patch. */
function fileList(before, after) {
  const lines = (text, mark) => text.split("\n").slice(0, -1).map((l) => `${mark}${l}`);
  const files = [];
  for (const path of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    if (before[path] === after[path]) continue;
    if (!(path in after)) files.push(patchedFile(path, lines(before[path], "-"), { status: "removed" }));
    else if (!(path in before)) files.push(patchedFile(path, lines(after[path], "+"), { status: "added" }));
    else files.push(patchedFile(path, [...lines(before[path], "-"), ...lines(after[path], "+")]));
  }
  return files;
}

const runCaller = (dir, tree) => spawnSync(process.execPath, [join(dir, tree, CALLER)], { encoding: "utf8" });

test("AC-3964-1, AC-3964-2: the PR check refuses an unresolved .mjs.onrails-new and accepts the reconciled update", async () => {
  const dir = tmp();
  init(dir, { kitDir: makeKit("0.1.0", trees({ [PROVIDER]: providerV1 })), log: logger() });
  for (const tree of [".agents", ".claude"]) put(dir, `${tree}/${PROVIDER}`, localEdit);
  const base = snapshot(dir);

  assert.equal(await update(dir, { kitDir: makeKit("0.2.0", trees({ [PROVIDER]: providerV2, [CALLER]: callerV2 })), log: logger() }), 0);
  const updated = snapshot(dir);
  for (const tree of [".agents", ".claude"]) {
    // Keeps working: the local provider stays, the kit's goes next to it.
    assert.equal(updated[`${tree}/${PROVIDER}`], localEdit);
    assert.equal(updated[`${tree}/${PROVIDER}.onrails-new`], providerV2);
    // The new caller and the old provider together: the caller can't load.
    const broken = runCaller(dir, tree);
    assert.notEqual(broken.status, 0);
    assert.match(broken.stderr, /shout/);
  }

  const refused = rules({ body: "Updates onRails.\n\nCloses #5", branch: "feat/5-update-onrails", files: fileList(base, updated) });
  assert.equal(refused.status, 1, refused.stderr);
  for (const tree of [".agents", ".claude"]) assert.match(refused.stderr, new RegExp(`${tree.replace(".", "\\.")}/${PROVIDER.replaceAll(".", "\\.")}\\.onrails-new: an unresolved kit update`));

  // Reconcile: the person's edit plus the new export, and the offered copy deleted.
  for (const tree of [".agents", ".claude"]) {
    put(dir, `${tree}/${PROVIDER}`, `${localEdit}export const shout = (s) => s.toUpperCase();\n`);
    rmSync(join(dir, tree, `${PROVIDER}.onrails-new`));
  }
  const reconciled = snapshot(dir);
  // The whole pull request against its base, and the reconcile commit alone, whose removal isn't an addition.
  for (const files of [fileList(base, reconciled), fileList(updated, reconciled)]) {
    const accepted = rules({ body: "Updates onRails.\n\nCloses #5", branch: "feat/5-update-onrails", files });
    assert.equal(accepted.status, 0, accepted.stderr);
    assert.doesNotMatch(accepted.stderr, /onrails-new/);
  }
  assert.ok(fileList(updated, reconciled).some(([name, , , , status]) => name.endsWith(".onrails-new") && status === "removed"));
  for (const tree of [".agents", ".claude"]) {
    const works = runCaller(dir, tree);
    assert.equal(works.status, 0, works.stderr);
    assert.equal(works.stdout, "HELLO\n");
  }
});

test("AC-3964-1: a rename to .mjs.onrails-new fails, and outside the skill trees or another suffix it doesn't", () => {
  const problems = unresolvedNewProblems([
    { filename: ".agents/skills/a/x.mjs.onrails-new", status: "renamed", previous_filename: ".agents/skills/a/y.mjs" },
    { filename: ".Claude/Skills/a/x.mjs.onrails-new", status: "modified" },
    { filename: ".agents/skills/a/x.mjs", status: "renamed", previous_filename: ".agents/skills/a/x.mjs.onrails-new" },
    { filename: ".agents/skills/a/notes.md.onrails-new", status: "added" },
    { filename: "src/x.mjs.onrails-new", status: "added" },
    { filename: ".claude/skills/a/x.mjs.onrails-new", status: "removed" },
  ]);
  assert.deepEqual(problems.map((p) => p.split(":")[0]), [".agents/skills/a/x.mjs.onrails-new", ".Claude/Skills/a/x.mjs.onrails-new"]);
  assert.match(problems[0], /Merge it into \.agents\/skills\/a\/x\.mjs,/);
});
