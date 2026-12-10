// Shared set-up for the #1741 tests (manifest-merge.test.mjs, carry-manifest.test.mjs): manifests in the format
// cli/scripts/bundle.mjs writes, and a reviewed branch whose catch-up merge of main conflicts only in
// plugin/cli/kit/manifest.json, resolved the way `coordinate` step 7 says: manifest-merge.mjs on the three versions
// `git show :1:`, `:2:` and `:3:` give.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { GIT_ENV, push, reviewed } from "./insights-carry-fakes.mjs";
import { SCRIPTS, git, put } from "./insights-land-fakes.mjs";

export const MANIFEST = "plugin/cli/kit/manifest.json";
export const SCRIPT = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/manifest-merge.mjs", import.meta.url));

/** A made-up 64-hex SHA-256: `n` repeated. */
export const h = (n) => String(n).repeat(64).slice(0, 64);

/** A manifest's text exactly as bundle.mjs writes it. */
export const text = ({ kitVersion = "0.8.2", core = {}, packs = {}, addons = {}, templates = {} } = {}) =>
  `${JSON.stringify({ kitVersion, core, packs, addons, templates }, null, 2)}\n`;

const CORE = { "AGENTS.md": h(1), "CLAUDE.md": h(2), ".agents/skills/a/SKILL.md": h(3), ".agents/skills/b/SKILL.md": h(4) };
const TEMPLATES = { "research-library": { "README.md": h(5), "notes/a.md": h(6) } };
/** Main before the branch; the branch changes skill a's hash, main changes skill b's: adjacent lines, so git conflicts. */
export const BASE = text({ core: CORE, templates: TEMPLATES });
export const OURS = text({ core: { ...CORE, ".agents/skills/a/SKILL.md": h(7) }, templates: TEMPLATES });
export const THEIRS = text({ core: { ...CORE, ".agents/skills/b/SKILL.md": h(8) }, templates: TEMPLATES });
/** The one right answer, written out by hand: both changes. */
export const MERGED = text({ core: { ...CORE, ".agents/skills/a/SKILL.md": h(7), ".agents/skills/b/SKILL.md": h(8) }, templates: TEMPLATES });

/** manifest-merge.mjs with these args, from `cwd`. */
export function mm(args, cwd = tmp("onrails-mm-"), script = SCRIPT) {
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8", env: safeEnv({ ...GIT_ENV }) });
}

/** `--check` with the copy of the script in the coordinator's clone, which reads that checkout, as carry does. */
export const checkIn = (fx, shas) => mm(["--check", ...shas], fx.dir, join(fx.dir, SCRIPTS, "manifest-merge.mjs"));

/** The three-file form on these texts. */
export function mergeTexts(base, ours, theirs) {
  const dir = tmp("onrails-mm-files-");
  const files = [["base", base], ["ours", ours], ["theirs", theirs]].map(([name, t]) => {
    writeFileSync(join(dir, name), t);
    return join(dir, name);
  });
  return mm(files, dir);
}

/**
 * A reviewed branch whose catch-up merge conflicts only in the manifest. `feature` and `onMain` add files on each
 * side; `extra` adds to the base commit.
 */
export function manifestBranch({ feature = {}, onMain = {}, extra = {}, ours = OURS, theirs = THEIRS } = {}) {
  return reviewed({
    base: { [MANIFEST]: BASE, ...extra },
    feature: { [MANIFEST]: ours, "app.txt": "feature\n", ...feature },
    onMain: { [MANIFEST]: theirs, "main.txt": "main\n", ...onMain },
  });
}

/**
 * Step 7's catch-up in the branch's clone: `git merge origin/main` conflicts, the manifest is written from
 * manifest-merge.mjs on the three stages, `edit(seed)` runs (a hand edit, or nothing), and the merge is committed and
 * pushed. Returns the merge sha.
 */
export function ruleMerge(fx, edit = () => {}) {
  const r = spawnSync("git", ["merge", "-q", "--no-edit", "origin/main"], { cwd: fx.seed, encoding: "utf8", env: safeEnv(GIT_ENV) });
  assert.equal(r.status, 1, `the merge conflicts: ${r.stdout}${r.stderr}`);
  const stages = [1, 2, 3].map((n) => git(fx.seed, "show", `:${n}:${MANIFEST}`) + "\n");
  const merged = mergeTexts(...stages);
  assert.equal(merged.status, 0, merged.stderr);
  put(fx.seed, MANIFEST, merged.stdout);
  edit(fx.seed);
  git(fx.seed, "add", "-A");
  git(fx.seed, "commit", "-q", "--no-edit");
  return push(fx);
}

/** A hand edit beside the rule's manifest: `path` gets one changed line. */
export const handEdit = (path) => (seed) => put(seed, path, "changed by hand\n");
