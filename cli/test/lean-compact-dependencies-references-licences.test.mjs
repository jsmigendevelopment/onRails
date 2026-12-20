// #3253 slice 4: references/licences.md, the licence decision for a pinned package version, says the same in fewer
// bytes. The test walks a realistic prompt (an exact version with its SPDX id) and a nearby alternative (only an
// acronym from a README) through the entry file, in both host copies, from the repo source, and checks that the
// licence categories, their exceptions and the escalation paths stay distinct.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const HOSTS = [".agents/skills", ".claude/skills"];
const SKILL = "dependencies";
const REF = "references/licences.md";
// UTF-8 bytes of references/licences.md on aimain before #3253 slice 4 (dd4b7531), the same on both hosts.
const REF_BYTES_BEFORE = 955;

const read = (host, path) => readFileSync(`${ROOT}${host}/${SKILL}/${path}`, "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");

const SAFE = ["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "0BSD", "Zlib", "Unlicense", "CC0-1.0", "BSL-1.0",
  "BlueOak-1.0.0", "Python-2.0", "CC-BY-4.0"];
const BANNED = ["AGPL", "SSPL", "BUSL-1.1", "FSL", "Elastic", "PolyForm", "Commons Clause", "\"source-available\""];
// Each category's exceptions and escalation paths, in the order the reader meets them.
const STEPS = [
  "# Licences",
  "`dependencies` rules 7 to 9, numbered as in the skill",
  "the SPDX id of the exact version you ship",
  "7. **Safe for a product that may be closed-source or sold as a service:**",
  "MPL-2.0 is fine to use, but changes you make to its files must be published.",
  "8. **Not allowed in shipped code:**",
  "with use limits.",
  "GPL is for reading ideas only; never bundle or link it.",
  "LGPL only if linked dynamically and unmodified.",
  "If nothing allowed fits, build it yourself.",
  "9. **Read the SPDX id, not the acronym.**",
  "BSL-1.0 is permissive Boost; BUSL-1.1 is restricted Business Source.",
  "Server parts are often licensed differently from client SDKs, so check the part you actually run.",
];

/** Whether an SPDX id is named, whole, in a line (so BSL-1.0 never matches inside BUSL-1.1). */
const names = (line, id) => new RegExp(`(?<![\\w.-])${id.replace(/[.]/g, "\\.")}(?![\\w-])`).test(line);
const ruleLine = (text, lead) => text.split("\n").find((l) => l.includes(lead)) ?? "";

/** The References table rows of the entry file, as [path, load when]. */
const references = (entry) =>
  [...entry.slice(entry.indexOf("\n## References")).matchAll(/^\| `([^`]+)` \| ([^|]+) \|$/gm)].map((m) => [m[1], m[2].trim()]);

/** Problems with the licence path, or [] when every category, exception and escalation stays distinct. */
function problems(ref) {
  const out = [];
  let at = -1;
  for (const line of STEPS) {
    const next = ref.indexOf(line, at + 1);
    if (next < 0) out.push(`missing: ${line}`);
    else at = next;
  }
  const safe = ruleLine(ref, "**Safe for a product");
  const banned = ruleLine(ref, "**Not allowed in shipped code:**");
  for (const id of SAFE) if (!names(safe, id) || names(banned, id)) out.push(`not only safe: ${id}`);
  for (const id of BANNED) if (!banned.includes(id) || safe.includes(id)) out.push(`not only banned: ${id}`);
  return out;
}

test("AC-12-4: WHEN the exact package version has an SPDX identifier THEN the licence categories, exceptions and escalation paths stay distinct", () => {
  // Realistic prompt: "fixture-boost-helpers@1.4.2 reports BSL-1.0 from npm view: can we ship it?"
  for (const host of HOSTS) {
    const entry = read(host, "SKILL.md");
    const row = references(entry).filter(([, when]) => /Rule 6\b/.test(when) && when.includes("SPDX id of the exact version"));
    assert.deepEqual(row.map(([path]) => path), [REF], `${host}: the licence step loads the reference`);
    const ref = read(host, REF);
    assert.deepEqual(problems(ref), [], `${host}: the licence path is complete`);
    assert.ok(names(ruleLine(ref, "**Safe for a product"), "BSL-1.0"), `${host}: BSL-1.0 is safe`);
    assert.ok(names(ruleLine(ref, "**Not allowed in shipped code:**"), "BUSL-1.1"), `${host}: BUSL-1.1 is not`);
  }
});

test("AC-12-4 nearby alternative: only an acronym from a README, so the entry sends the reader back for the exact version's SPDX id", () => {
  // Nearby prompt: "the README badge says BSL: is it fine?"
  for (const host of HOSTS) {
    const entry = read(host, "SKILL.md");
    assert.match(entry, /6\. \*\*Check the licence of the exact version you ship\.\*\* Read the SPDX id from the registry/);
    assert.match(entry, /not a README or a search summary/);
    assert.match(entry, /9\. \*\*Read the SPDX id, not the acronym\.\*\*/);
    for (const moved of ["BSL-1.0", "BUSL-1.1", "PolyForm", "MPL-2.0"]) assert.ok(!entry.includes(moved), `${host}: ${moved} lives only in the reference`);
  }
});

test("AC-12-4: the licence task reads fewer UTF-8 bytes than the aimain baseline, separate from startup", () => {
  for (const host of HOSTS) {
    const entry = bytes(read(host, "SKILL.md"));
    const ref = bytes(read(host, REF));
    assert.ok(ref < REF_BYTES_BEFORE, `${host}/${SKILL}/${REF}: ${REF_BYTES_BEFORE} B before, ${ref} after`);
    assert.ok(entry + ref < entry + REF_BYTES_BEFORE, `${host}: task ${entry + REF_BYTES_BEFORE} B before, ${entry + ref} after`);
  }
});

test("AC-12-4: both host copies of the reference are identical", () => {
  assert.equal(read(HOSTS[1], REF), read(HOSTS[0], REF));
});

test("AC-12-4 catches: a shorter path that drops an exception or escalation, or moves a licence across categories", () => {
  const ref = read(HOSTS[0], REF);
  for (const line of STEPS) {
    const shorter = ref.replace(line, "");
    assert.ok(bytes(shorter) < bytes(ref));
    assert.ok(problems(shorter).some((p) => p.startsWith("missing:")), `dropping "${line}" is caught`);
  }
  const moved = ref.replace(", BSL-1.0,", ",").replace("AGPL, SSPL,", "AGPL, SSPL, BSL-1.0,");
  assert.notEqual(moved, ref);
  assert.ok(problems(moved).includes("not only safe: BSL-1.0"), "a safe licence moved to the block-list is caught");
});

test("AC-12-4 catches: differing host copies", () => {
  const ref = read(HOSTS[0], REF);
  const drifted = ref.replace("never bundle or link it", "avoid bundling it");
  assert.notEqual(drifted, ref);
  assert.throws(() => assert.equal(drifted, ref));
});
