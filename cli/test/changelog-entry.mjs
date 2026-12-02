import assert from "node:assert/strict";

const VERSION_HEADING = /^##[ \t]+\[(?:Unreleased|\d+\.\d+\.\d+)\](?:[ \t]|$)/;
const SECTION_HEADING = /^##(?:[ \t]|$)/;
const FENCE_MARKER = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/** Requires an entry in the body of an Unreleased or released version section. */
export function assertChangelogEntry(changelog, pattern) {
  const sections = [];
  let body;
  let fence;
  for (const line of changelog.split(/\r?\n/)) {
    const marker = FENCE_MARKER.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && /^[ \t]*$/.test(marker[2])) {
        fence = undefined;
      }
      continue;
    }
    if (marker) {
      fence = marker[1];
      continue;
    }
    if (SECTION_HEADING.test(line)) {
      body = VERSION_HEADING.test(line) ? [] : undefined;
      if (body) sections.push(body);
    } else {
      body?.push(line);
    }
  }
  const found = sections.some((section) => pattern.test(section.join("\n")));
  assert.ok(found, `CHANGELOG.md has no version section with an entry matching ${pattern}`);
}
