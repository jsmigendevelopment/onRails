// #1741: manifest-merge.mjs, the fixed rule for a catch-up merge whose only conflict is plugin/cli/kit/manifest.json.
// The three-file form merges per file, three ways, and prints bundle.mjs's format; `--check` reads the four versions
// through carry's isolated git and exits 0 only when the merge's file is exactly that merge. Expected texts are written
// out by hand in manifest-merge-fakes.mjs, never computed the way the script computes them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { manifestConflict } from "../../.agents/skills/coordinate/scripts/insights-carry.mjs";
import { BASE, MANIFEST, MERGED, OURS, THEIRS, checkIn, h, manifestBranch, mergeTexts, mm, ruleMerge, text } from "./manifest-merge-fakes.mjs";
import { git, put } from "./insights-land-fakes.mjs";

const REAL = fileURLToPath(new URL("../../plugin/cli/kit/manifest.json", import.meta.url));
const COORDINATE = fileURLToPath(new URL("../../.agents/skills/coordinate/SKILL.md", import.meta.url));

test("AC-1741-1: WHEN main and the branch change different keys of the manifest THEN it prints the JSON with both changes, in bundle.mjs's format", () => {
  const r = mergeTexts(BASE, OURS, THEIRS);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, MERGED);
});

test("AC-1741-1: WHEN they change different files of one templates entry THEN both changes are kept", () => {
  const t = (files) => text({ core: { "AGENTS.md": h(1) }, templates: { "research-library": files } });
  const base = { "README.md": h(5), "notes/a.md": h(6) };
  const r = mergeTexts(t(base), t({ ...base, "README.md": h(7) }), t({ ...base, "notes/a.md": h(8) }));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, t({ "README.md": h(7), "notes/a.md": h(8) }));
});

test("AC-1741-1: keys added on each side, a removal and a name added whole keep bundle.mjs's order", () => {
  const core = { "AGENTS.md": h(1), ".agents/skills/a/SKILL.md": h(2), ".agents/skills/c/SKILL.md": h(3), ".codex/hooks.json": h(4) };
  const ours = { "AGENTS.md": h(1), ".agents/skills/a/SKILL.md": h(2), ".agents/skills/a/x.md": h(5), ".agents/skills/c/SKILL.md": h(3), ".codex/hooks.json": h(4) };
  const theirs = { "AGENTS.md": h(1), ".agents/skills/a/SKILL.md": h(2), ".agents/skills/b/SKILL.md": h(6), ".agents/skills/c/SKILL.md": h(3) };
  const r = mergeTexts(text({ core }), text({ core: ours, templates: { docs: { "a.md": h(7) } } }), text({ core: theirs }));
  assert.equal(r.status, 0, r.stderr);
  const want = { "AGENTS.md": h(1), ".agents/skills/a/SKILL.md": h(2), ".agents/skills/a/x.md": h(5), ".agents/skills/b/SKILL.md": h(6), ".agents/skills/c/SKILL.md": h(3) };
  assert.equal(r.stdout, text({ core: want, templates: { docs: { "a.md": h(7) } } }));
});

test("AC-1741-1: kitVersion is main's, unless only the branch changed it", () => {
  const v = (kitVersion) => text({ kitVersion, core: { "AGENTS.md": h(1) } });
  assert.equal(mergeTexts(v("1.0.0"), v("1.1.0"), v("1.0.0")).stdout, v("1.1.0"), "only the branch changed it");
  assert.equal(mergeTexts(v("1.0.0"), v("1.1.0"), v("1.2.0")).stdout, v("1.2.0"), "both changed it: main's");
  assert.equal(mergeTexts(v("1.0.0"), v("1.0.0"), v("1.2.0")).stdout, v("1.2.0"), "only main changed it");
});

test("AC-1741-2: WHEN both change one file's hash differently THEN it exits 1 and prints nothing", () => {
  const r = mergeTexts(BASE, OURS, text({ core: { ...JSON.parse(BASE).core, ".agents/skills/a/SKILL.md": h(9) }, templates: JSON.parse(BASE).templates }));
  assert.equal(r.status, 1, r.stdout);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /\.agents\/skills\/a\/SKILL\.md/);
});

test("#1741 threat 4: a template name removed on one side and changed on the other, or a file added twice with different hashes, exits 1", () => {
  const t = (templates) => text({ core: { "AGENTS.md": h(1) }, templates });
  const removed = mergeTexts(t({ lib: { "a.md": h(2) } }), t({}), t({ lib: { "a.md": h(3) } }));
  assert.equal(removed.status, 1, removed.stdout);
  assert.equal(removed.stdout, "");
  const twice = mergeTexts(t({}), t({ lib: { "a.md": h(2) } }), t({ lib: { "a.md": h(3) } }));
  assert.equal(twice.status, 1, twice.stdout);
  assert.equal(twice.stdout, "");
});

/** A commit on top of the rule's merge `good` that `change(seed)` makes, pushed as its own branch and fetched. */
function onTop(fx, good, name, change) {
  git(fx.seed, "checkout", "-q", "--detach", good);
  change(fx.seed);
  git(fx.seed, "add", "-A");
  git(fx.seed, "commit", "-q", "-m", name);
  git(fx.seed, "push", "-q", "origin", `HEAD:refs/heads/${name}`);
  git(fx.dir, "fetch", "-q", "origin");
  return git(fx.seed, "rev-parse", "HEAD");
}

/** The three shas a --check of `good` names first: the merge base, the branch and main. */
const sides = (fx, good) => [git(fx.dir, "merge-base", fx.from, `${good}^2`), fx.from, git(fx.dir, "rev-parse", `${good}^2`)];

test("AC-1741-3: WHEN a merge's manifest has a key or value neither side had THEN --check exits 1", unixOnly, () => {
  const fx = manifestBranch();
  const good = ruleMerge(fx);
  const ok = checkIn(fx, [...sides(fx, good), good]);
  assert.equal(ok.status, 0, ok.stderr);
  const merged = JSON.parse(MERGED);
  const cases = { "key-neither-had": { ...merged.core, "evil.md": h(9) }, "value-neither-had": { ...merged.core, "AGENTS.md": h(9) } };
  for (const [name, core] of Object.entries(cases)) {
    const forged = onTop(fx, good, name, (seed) => put(seed, MANIFEST, text({ core, templates: merged.templates })));
    const r = checkIn(fx, [...sides(fx, good), forged]);
    assert.equal(r.status, 1, `${name}: ${r.stdout}`);
    assert.match(r.stderr, /isn't the rule's merge/, name);
  }
});

test("#1741 threat 6: --check refuses a manifest that is a symlink at the merge", unixOnly, () => {
  const fx = manifestBranch();
  const good = ruleMerge(fx);
  const link = onTop(fx, good, "link", (seed) => {
    put(seed, "real.json", MERGED);
    rmSync(join(seed, MANIFEST));
    symlinkSync("../../../real.json", join(seed, MANIFEST));
  });
  const r = checkIn(fx, [...sides(fx, good), link]);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /isn't a regular file/);
});

const SHAPES = {
  "not JSON": "{ not json\n",
  "an array": "[]\n",
  "another top-level key": JSON.stringify({ ...JSON.parse(BASE), extra: {} }),
  "a missing key": JSON.stringify({ kitVersion: "1", core: {}, packs: {}, addons: {} }),
  "a kitVersion that isn't a string": JSON.stringify({ ...JSON.parse(BASE), kitVersion: 8 }),
  "a hash of 63 hex": text({ core: { "AGENTS.md": h(1).slice(1) } }),
  "an upper-case hash": text({ core: { "AGENTS.md": "A".repeat(64) } }),
  "a packs entry that isn't a map": text({ packs: { web: h(1) } }),
  "an addons entry that maps to a non-hash": text({ addons: { web: { "a.md": "x" } } }),
  "a templates entry that is an array": text({ templates: { lib: [h(1)] } }),
};

test("AC-1741-5: WHEN the file isn't the manifest's shape THEN it exits 1", () => {
  for (const [name, bad] of Object.entries(SHAPES)) {
    for (const at of [0, 1, 2]) {
      const sides = [BASE, OURS, THEIRS];
      sides[at] = bad;
      const r = mergeTexts(...sides);
      assert.equal(r.status, 1, `${name} as side ${at}: ${r.stdout}`);
      assert.equal(r.stdout, "", `${name}: prints nothing`);
    }
  }
});

test("AC-1741-5: WHEN the real manifest on main is merged with itself THEN it exits 0, byte for byte", () => {
  const real = readFileSync(REAL, "utf8");
  const r = mm([REAL, REAL, REAL]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, real);
});

test("AC-1741-5: WHEN a path only looks like the manifest THEN it isn't treated as the manifest", () => {
  const oid = (n) => String(n).repeat(40);
  const out = (path, mode = "100644") => `${oid(9)}\0${[1, 2, 3].map((s) => `${mode} ${oid(s)} ${s}\t${path}`).join("\0")}\0\0`
    + `1\0${path}\0CONFLICT (contents)\0CONFLICT (contents): Merge conflict in ${path}\n\0`;
  assert.deepEqual(manifestConflict(out(MANIFEST)), { tree: oid(9), stages: [oid(1), oid(2), oid(3)] }, "the real path is read");
  for (const path of ["cli/kit/manifest.json", "plugin/cli/kit/sub/manifest.json", "plugin/cli/kit/Manifest.json", "Plugin/cli/kit/manifest.json", "./plugin/cli/kit/manifest.json"]) {
    assert.equal(manifestConflict(out(path)), null, path);
  }
  assert.equal(manifestConflict(out(MANIFEST, "120000")), null, "a symlink");
  assert.equal(manifestConflict(out(MANIFEST, "100755")), null, "an executable");
});

test("#1741 threat 3: a second conflicted path, a missing stage or another conflict message isn't the manifest's case", () => {
  const oid = (n) => String(n).repeat(40);
  const entries = (path) => [1, 2, 3].map((s) => `100644 ${oid(s)} ${s}\t${path}`);
  const msg = (path, type) => `1\0${path}\0${type}\0${type}: ${path}\n\0`;
  const out = (list, messages = "") => `${oid(9)}\0${list.join("\0")}\0\0${messages}`;
  assert.equal(manifestConflict(out([...entries(MANIFEST), ...entries("README.md")])), null, "two conflicted files");
  assert.equal(manifestConflict(out(entries(MANIFEST).slice(1))), null, "no base stage (both added it)");
  assert.equal(manifestConflict(out(entries(MANIFEST), msg("docs/x.md", "CONFLICT (directory rename split)"))), null, "another conflict's message");
  assert.equal(manifestConflict(out(entries(MANIFEST), msg(MANIFEST, "CONFLICT (modify/delete)"))), null, "another kind of conflict on it");
  assert.equal(manifestConflict(`${oid(9)}\0${entries(MANIFEST).join("\0")}`), null, "cut-off output");
  assert.notEqual(manifestConflict(out(entries(MANIFEST), msg("app.txt", "Auto-merging") + msg(MANIFEST, "CONFLICT (contents)"))), null, "git's notes pass");
});

test("#1741 self-attack: a path named like an Object member is a key, never an inherited value", () => {
  const core = { "AGENTS.md": h(1) };
  const r = mergeTexts(text({ core }), text({ core: { ...core, constructor: h(2) } }), text({ core: { ...core, toString: h(3) } }));
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).core, { "AGENTS.md": h(1), constructor: h(2), toString: h(3) });
  const proto = `{"kitVersion":"1","core":{"__proto__":"${h(4)}"},"packs":{},"addons":{},"templates":{}}\n`;
  const p = mergeTexts(text({ kitVersion: "1" }), proto, text({ kitVersion: "1" }));
  assert.equal(p.status, 0, p.stderr);
  assert.equal(JSON.parse(p.stdout).core.__proto__, h(4), "kept as the branch's own key");
});

test("#1741: a usage or git error exits 2", unixOnly, () => {
  assert.equal(mm([]).status, 2);
  assert.equal(mm(["a", "b"]).status, 2);
  assert.equal(mm(["/nonexistent/a", "/nonexistent/b", "/nonexistent/c"]).status, 2, "a missing file");
  assert.equal(mm(["--check", "a".repeat(40), "b".repeat(40), "c".repeat(40)]).status, 2, "three shas");
  const r = checkIn(manifestBranch(), "abcd".split("").map((c) => c.repeat(40)));
  assert.equal(r.status, 2, `shas that aren't commits: ${r.stderr}`);
});

test("AC-1741-6: WHEN coordinate step 7 is read THEN it holds change 4", () => {
  // #2743: the conflict handling moved to references/merge-conflicts.md, which step 7's catch-up bullet links.
  const bullet = readFileSync(COORDINATE, "utf8").split("\n").find((l) => l.includes("**Base behind main?**"));
  assert.ok(bullet, "step 7's catch-up bullet");
  assert.match(bullet, /\[references\/merge-conflicts\.md\]\(references\/merge-conflicts\.md\)/);
  const step = readFileSync(join(dirname(COORDINATE), "references", "merge-conflicts.md"), "utf8").split("\n").find((l) => l.includes("conflicts only in `plugin/cli/kit/manifest.json`"));
  assert.ok(step, "the reference's manifest bullet");
  assert.match(step, /A merge that conflicts only in `plugin\/cli\/kit\/manifest\.json`\? Write that file from `manifest-merge\.mjs`/);
  assert.match(step, /from your checkout of main, on the three versions `git show :1:`, `:2:` and `:3:` give\), add it, and commit the merge\. Then `carry` as usual\. Any other conflict goes back to the branch's lane, as today\./);
});

test("#1741 threat 7: WHEN the rule's manifest doesn't match the files THEN bundle.mjs --check still fails it", () => {
  // A small copy of the kit: bundle.mjs, cli/src, and one file for each core entry.
  const repo = tmp("onrails-mm-kit-");
  const cli = fileURLToPath(new URL("..", import.meta.url));
  for (const p of ["scripts/bundle.mjs", "src", "bin/cli.mjs", "LICENSE", "package.json"]) cpSync(join(cli, p), join(repo, "cli", p), { recursive: true });
  cpSync(join(cli, "..", "NOTICE"), join(repo, "NOTICE"));
  for (const p of ["AGENTS.md", "CLAUDE.md", ".agents/skills/a/SKILL.md", ".agents/docs/a/README.md", ".agents/tools/a.mjs", ".claude/skills/a/SKILL.md", ".claude/settings.json", ".claude/hooks/a.mjs",
    ".codex/config.toml", ".codex/hooks.json", ".codex/rules/a.rules", ".github/ISSUE_TEMPLATE/slice.md", "stacks/.keep"]) put(repo, p, `${p}\n`);
  const bundle = (...args) => spawnSync(process.execPath, [join(repo, "cli/scripts/bundle.mjs"), ...args], { cwd: repo, encoding: "utf8", env: safeEnv() });
  assert.equal(bundle().status, 0, "the copy bundles");
  assert.equal(bundle("--check").status, 0, "and matches its files");
  const real = readFileSync(join(repo, MANIFEST), "utf8");
  const changed = real.replace(/"\.agents\/skills\/a\/SKILL\.md": "[0-9a-f]{64}"/, `".agents/skills/a/SKILL.md": "${h(9)}"`);
  assert.notEqual(changed, real);
  const merged = mergeTexts(real, changed, real);
  assert.equal(merged.status, 0, "the rule merges it: it has the manifest's shape");
  writeFileSync(join(repo, MANIFEST), merged.stdout);
  const r = bundle("--check");
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /differs: plugin\/cli\/kit\/manifest\.json/);
});
