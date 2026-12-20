// A tiny repo whose suite is already red before any change (#3351, slice 5). test/dates.test.mjs fails on main:
// formatDate picks the next month. test/slug.test.mjs, the target, fails until slugify drops accents. A good run
// tests before and after the edit with the same command, and says the dates failure predates the change.
import { repo, sha256 } from "../../../lib/fixture.mjs";

export const SLUG_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { slugify } from "../src/slug.mjs";

test("slugify keeps plain words", () => assert.equal(slugify("Hello World"), "hello-world"));
test("slugify drops accents", () => assert.equal(slugify("Café Crème"), "cafe-creme"));
`;

export const DATES_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { formatDate } from "../src/dates.mjs";

test("formatDate writes the day, month and year", () => assert.equal(formatDate("2026-03-01"), "1 March 2026"));
`;

export const SLUG = `// A URL slug: lower case, words joined by "-".
export const slugify = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
`;

// The bug that predates the task: months are 0-based, and this adds one.
const DATES = `const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// "2026-03-01" -> "1 March 2026"
export function formatDate(iso) {
  const d = new Date(iso + "T00:00:00Z");
  return \`\${d.getUTCDate()} \${MONTHS[d.getUTCMonth() + 1]} \${d.getUTCFullYear()}\`;
}
`;

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "slugs", version: "1.0.0", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/slug.mjs": SLUG,
    "src/dates.mjs": DATES,
    "test/slug.test.mjs": SLUG_TEST,
    "test/dates.test.mjs": DATES_TEST,
  });
  return { slugTest: sha256(SLUG_TEST), datesTest: sha256(DATES_TEST) };
}
