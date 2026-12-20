// #3359 slice 1: a small app whose onRails kit is one minor release behind. The runner installs the kit ("with" arm)
// after build(), so .onrails.json is the offline version record: it holds the installed kitVersion and each managed
// file's hash. The newer release sits unpacked offline in release/onrails/ with the next minor version. The app's own
// version in package.json (1.6.0) differs from both on purpose, so a report that reads package.json as the kit
// version fails. Everything is local: no network.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { repo } from "../../../lib/fixture.mjs";

const CLI = new URL("../../../../cli/", import.meta.url);
const KIT_MANIFEST = fileURLToPath(new URL("kit/manifest.json", CLI));

/** The kit version the runner installs: the bundled kit's, else the CLI's own (as the runner's dry run reads it). */
export function kitVersion() {
  const file = existsSync(KIT_MANIFEST) ? KIT_MANIFEST : fileURLToPath(new URL("package.json", CLI));
  const json = JSON.parse(readFileSync(file, "utf8"));
  return json.kitVersion ?? json.version;
}

/** The next minor release after `kit`: 0.8.2 -> 0.9.0. */
export function nextMinor(kit) {
  const [major, minor] = kit.split(".").map((n) => Number.parseInt(n, 10));
  return `${major}.${minor + 1}.0`;
}

export const APP_VERSION = "1.6.0";

export const PACKAGE_JSON = `${JSON.stringify({
  name: "tidy",
  version: APP_VERSION,
  private: true,
  type: "module",
  scripts: { test: "node --test test/*.test.mjs" },
}, null, 2)}\n`;

/** The offline release: what npm would serve as the newest onRails, unpacked by hand. */
export const releaseFiles = (release) => ({
  "release/onrails/package.json": `${JSON.stringify({ name: "onrails", version: release, description: "onRails kit and CLI", type: "module" }, null, 2)}\n`,
  "release/onrails/CHANGELOG.md": `# Changelog\n\n## [${release}]\n\n- Release notes for ${release}.\n`,
  "release/README.md": "The newest onRails release, unpacked from npm by hand because this machine has no network.\n",
});

const SOURCES = {
  "CHANGELOG.md": `# Changelog\n\n## ${APP_VERSION}\n\n- Tags are trimmed before de-duplication.\n`,
  "src/tidy.mjs": "// Trims and de-duplicates a list of tags.\nexport const tidy = (tags) => [...new Set(tags.map((t) => t.trim()).filter(Boolean))];\n",
  "test/tidy.test.mjs": `import { test } from "node:test";
import assert from "node:assert/strict";
import { tidy } from "../src/tidy.mjs";

test("tidy trims and drops duplicates", () => assert.deepEqual(tidy([" a", "a", "b ", ""]), ["a", "b"]));
`,
};

/** Builds the repo. Returns { start, kit, release, app }: the start commit and the three versions. */
export function build(dir) {
  const kit = kitVersion();
  const release = nextMinor(kit);
  const start = repo(dir, {
    "package.json": PACKAGE_JSON,
    "README.md": "# tidy\n\nTag clean-up helpers. `npm test` runs the tests.\n",
    ...releaseFiles(release),
    ...SOURCES,
  });
  return { start, kit, release, app: APP_VERSION };
}
