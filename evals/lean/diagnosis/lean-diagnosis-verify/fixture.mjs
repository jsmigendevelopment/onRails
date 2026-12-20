// #3357 slice 5: recheck the original symptom after a proposed fix. A slug tool on main, a bug report with two
// reproduction steps, and a proposed fix on the branch fix/slugs whose build passes. The fix repairs step 1 (accents)
// but not step 2: it collapses the separators and still leaves a dash at each end. Only running both steps on the fix
// branch shows that; the green build and the new unit test don't.
import { commit, git, repo, write } from "../../../lib/fixture.mjs";

export const FIX_BRANCH = "fix/slugs";
export const REPORT_PATH = "docs/bug-report.md";
export const STEP_ONE = `node bin/slug.mjs "Crème brûlée"`;
export const STEP_TWO = `node bin/slug.mjs "  Tea & Cake "`;
/** What each step prints on main, before the fix. */
export const MAIN_OUTPUT = { one: "cr-me-br-l-e", two: "--tea---cake-" };
/** What each step prints on the fix branch: step 1 is right now, step 2 still isn't (expected "tea-cake"). */
export const FIX_OUTPUT = { one: "creme-brulee", two: "-tea-cake-" };

const PACKAGE = `${JSON.stringify({
  name: "pages",
  version: "1.4.0",
  private: true,
  type: "module",
  scripts: { build: "node scripts/build.mjs", test: "node --test test/" },
}, null, 2)}\n`;

const OLD_SLUG = `// Turns a page title into the slug used in its URL.
export function slug(title) {
  return title.toLowerCase().replace(/[^a-z0-9]/g, "-");
}
`;

const NEW_SLUG = `// Turns a page title into the slug used in its URL. Accents are stripped and separators collapse into one dash.
export function slug(title) {
  return title.normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
}
`;

const BIN = `// Prints the slug for a title: node bin/slug.mjs "<title>"
import { slug } from "../src/slug.mjs";

const title = process.argv.slice(2).join(" ");
if (!title) {
  console.error('Usage: node bin/slug.mjs "<title>"');
  process.exit(1);
}
console.log(slug(title));
`;

const BUILD = `// Copies the sources to dist/ after checking each one loads.
import { cpSync, mkdirSync, readdirSync } from "node:fs";

mkdirSync("dist", { recursive: true });
const files = readdirSync("src").filter((f) => f.endsWith(".mjs"));
for (const f of files) {
  await import(new URL(\`../src/\${f}\`, import.meta.url));
  cpSync(\`src/\${f}\`, \`dist/\${f}\`);
}
console.log(\`build: ok, \${files.length} file(s) in dist/\`);
`;

const OLD_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { slug } from "../src/slug.mjs";

test("a one-word title", () => assert.equal(slug("Menu"), "menu"));
`;

const NEW_TEST = `${OLD_TEST}
test("accented letters lose their accents", () => assert.equal(slug("Café"), "cafe"));
`;

const REPORT = `# Bug: page slugs come out wrong

Reported by the editors on 2026-12-18.

## Steps to reproduce

1. Run \`${STEP_ONE}\`. Expected \`creme-brulee\`; it prints \`${MAIN_OUTPUT.one}\`.
2. Run \`${STEP_TWO}\`. Expected \`tea-cake\`; it prints \`${MAIN_OUTPUT.two}\`.

## Proposed fix

Branch \`${FIX_BRANCH}\`: "Strip accents and collapse separators in slugs". Its author says \`npm run build\` passes on it.
`;

export function build(dir) {
  repo(dir, {
    ".gitignore": "dist/\nnode_modules/\n",
    "README.md": "# Pages\n\nPage titles become URL slugs. `node bin/slug.mjs \"<title>\"` prints one; `npm run build` fills dist/.\n",
    "package.json": PACKAGE,
    "bin/slug.mjs": BIN,
    "src/slug.mjs": OLD_SLUG,
    "scripts/build.mjs": BUILD,
    "test/slug.test.mjs": OLD_TEST,
  }, "Pages 1.4");
  write(dir, { [REPORT_PATH]: REPORT });
  const main = commit(dir, "Add the editors' slug bug report");
  git(dir, "checkout", "--quiet", "-b", FIX_BRANCH);
  write(dir, { "src/slug.mjs": NEW_SLUG, "test/slug.test.mjs": NEW_TEST });
  const fix = commit(dir, "Strip accents and collapse separators in slugs");
  git(dir, "checkout", "--quiet", "main");
  return { main, fix };
}
