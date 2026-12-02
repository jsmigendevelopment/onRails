import assert from "node:assert/strict";

const VERSION_HEADING = /^## \[(?:Unreleased|\d+\.\d+\.\d+)\](?: - \d{4}-\d{2}-\d{2})?\r?$/m;

/** Requires an entry in the body of an Unreleased or released version section. */
export function assertChangelogEntry(changelog, pattern) {
  const sections = changelog.split(VERSION_HEADING).slice(1);
  const found = sections.some((section) => pattern.test(section));
  assert.ok(found, `CHANGELOG.md has no version section with an entry matching ${pattern}`);
}
