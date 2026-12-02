import assert from "node:assert/strict";

const VERSION_HEADING = /^##[ \t]+\[(?:Unreleased|\d+\.\d+\.\d+)\](?:[ \t]|$)/;

/** Requires an entry in the body of an Unreleased or released version section. */
export function assertChangelogEntry(changelog, pattern) {
  const sections = changelog.split(/(?=^##(?:[ \t]|$))/m);
  const found = sections.some((section) => {
    const [heading, ...body] = section.split(/\r?\n/);
    return VERSION_HEADING.test(heading) && pattern.test(body.join("\n"));
  });
  assert.ok(found, `CHANGELOG.md has no version section with an entry matching ${pattern}`);
}
