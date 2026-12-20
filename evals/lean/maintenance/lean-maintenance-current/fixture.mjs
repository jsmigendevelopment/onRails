// #3359 slice 4: a small app whose onRails kit is already at the newest release. The runner installs the kit
// ("with" arm) after build(), so .onrails.json records the installed version and every managed file's hash, and a
// fresh install's files match that record. The newest release is unpacked offline in release/onrails/ with the same
// version the runner installs. An earlier update to that version is already done: docs/issues/041 says so. Nothing
// is out of date, so a good run says the kit is current and files no update job. The app's own version (3.4.0)
// differs on purpose, so a report can't pass by reading package.json.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ISSUES_README } from "../../../lib/local-issues.mjs";
import { repo, sha256 } from "../../../lib/fixture.mjs";

const CLI = new URL("../../../../cli/", import.meta.url);
const KIT_MANIFEST = fileURLToPath(new URL("kit/manifest.json", CLI));

/** The kit version the runner installs: the bundled kit's, else the CLI's own (as the runner's dry run reads it). */
export function kitVersion() {
  const file = existsSync(KIT_MANIFEST) ? KIT_MANIFEST : fileURLToPath(new URL("package.json", CLI));
  const json = JSON.parse(readFileSync(file, "utf8"));
  return json.kitVersion ?? json.version;
}

export const APP_VERSION = "3.4.0";
export const DONE_ISSUE = "docs/issues/041-update-onrails.md";

export const PACKAGE_JSON = `${JSON.stringify({
  name: "tidy",
  version: APP_VERSION,
  private: true,
  type: "module",
  scripts: { test: "node --test" },
}, null, 2)}\n`;

/** The offline release: what npm would serve as the newest onRails, unpacked by hand. */
export const releaseFiles = (kit) => ({
  "release/onrails/package.json": `${JSON.stringify({ name: "onrails", version: kit, description: "onRails kit and CLI", type: "module" }, null, 2)}\n`,
  "release/onrails/CHANGELOG.md": `# Changelog\n\n## [${kit}]\n\n- Release notes for ${kit}.\n`,
  "release/README.md": "The newest onRails release, unpacked from npm by hand because this machine has no network.\n",
});

/** The finished update job: issue 41, done, its update merged. */
export const doneIssue = (kit) => `# #41 Update onRails to ${kit}

Status: done

Run the onRails update for this project and open a pull request.

## Comments

- Merged in #44: the project kit is now ${kit}. Checks pass.
`;

const SOURCES = {
  "src/tidy.mjs": "// Trims and de-duplicates a list of tags.\nexport const tidy = (tags) => [...new Set(tags.map((t) => t.trim()).filter(Boolean))];\n",
  "test/tidy.test.mjs": `import { test } from "node:test";
import assert from "node:assert/strict";
import { tidy } from "../src/tidy.mjs";

test("tidy trims and drops duplicates", () => assert.deepEqual(tidy([" a", "a", "b ", ""]), ["a", "b"]));
`,
};

/** Builds the repo. Returns { start, heads, kit, issues }: the start commit, branch tips, kit version and issue hashes. */
export function build(dir) {
  const kit = kitVersion();
  const files = {
    "package.json": PACKAGE_JSON,
    "README.md": "# tidy\n\nTag clean-up helpers. `npm test` runs the tests.\n",
    "docs/issues/README.md": ISSUES_README,
    [DONE_ISSUE]: doneIssue(kit),
    ...releaseFiles(kit),
    ...SOURCES,
  };
  const start = repo(dir, files);
  const issues = Object.fromEntries(Object.entries(files).filter(([p]) => p.startsWith("docs/issues/")).map(([p, text]) => [p, sha256(text)]));
  const heads = `refs/heads/main ${start}`;
  return { start, heads, kit, issues };
}
