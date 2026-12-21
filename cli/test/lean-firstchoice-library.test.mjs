// #3931 slice 5 (M1): capture into an existing library is separate from first setup. A reader of research's
// references/library.md, in either host's copy, who already has a library (`library` set) reaches the capture steps,
// the privacy rules and the rule for who publishes (the person merges; agents open the pull request and never merge
// it) without reading "No library yet". First setup stays in the file, last, and "Find the library" still routes to it.
// Reads files only: no library is made, cloned or pushed.
//
// Reading path, in UTF-8 bytes from the top of the file:
// - known library: the intro, "Write directly to the library", "When", "Find the library", "Capture", "Privacy" and
//   "Who runs it". Before this slice "Who runs it" came after "No library yet", so the path was the whole file:
//   8,091 bytes (aimain f89b902d). After: everything above "## No library yet".
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const COPIES = [".agents/skills/research/references/library.md", ".claude/skills/research/references/library.md"];
const OLD = 8091;
const SETUP = "## No library yet";
const KNOWN = ["## Write directly to the library", "## When", "## Find the library", "## Capture", "## Privacy", "## Who runs it"];
// First-setup recipes a project with a known library must not have to read.
const SETUP_ONLY = ["Want a private research library?", "npx onrails research-library init", "gh repo create", "Never offer again."];
// Who publishes: the person merges; the agent opens the pull request and never merges it.
const PUBLISH = [
  "Below Full, the person merges each library pull request.",
  "On Full, it stays open for the person, who finds it in the library.",
  "Then `gh pr create --repo <owner/repo> --base main --head research/<slug>`.",
  "Never merge it.",
  "A helper on the everyday model (see `routing`) can do the copying, index, checks and pull request",
];
// Privacy: private evidence never leaves the library.
const PRIVACY = [
  "In `private` mode its link goes nowhere else: not in an FYI, the board, an issue, a project file or the handoff to the CTO.",
  "Nothing goes from the library into another repo: no text, no names, no links.",
  "A public app gets nothing about the library: no pull request link, no repo name.",
  "`library` and `library_path` live in `~/.onrails/profile.toml` only. Never write them into a project.",
  "Never fall back to a public repo.",
  "anything but `true` fails",
];

const bytes = (s) => Buffer.byteLength(s, "utf8");
const read = (rel) => readFileSync(join(REPO, rel), "utf8");

/** The known-library reading path, or the reasons a copy breaks it. */
function knownPath(text) {
  const problems = [];
  const at = text.indexOf(`\n${SETUP}\n`);
  if (at === -1) return { problems: ["no first-setup section"], bytes: null };
  const path = text.slice(0, at + 1);
  for (const h of KNOWN) if (!path.includes(`\n${h}\n`)) problems.push(`known path lacks ${h}`);
  for (const s of SETUP_ONLY) if (path.includes(s)) problems.push(`known path reads first setup: ${s}`);
  for (const s of PUBLISH) if (!path.includes(s)) problems.push(`known path lost the publish rule: ${s}`);
  for (const s of PRIVACY) if (!path.includes(s)) problems.push(`known path lost a privacy rule: ${s}`);
  if (!/`library` set\? Go to "Capture"\. Empty and `offered = false`\? Go to "No library yet"\./.test(path)) {
    problems.push("Find the library no longer routes a known library to Capture and a new one to setup");
  }
  return { problems, bytes: bytes(path) };
}

test("AC-12281007-5: both copies are equal and keep the commands, linked headings and setup steps", () => {
  const [a, b] = COPIES.map(read);
  assert.equal(b, a, "the .claude copy matches the .agents master");
  for (const h of [...KNOWN, SETUP]) assert.ok(a.includes(`\n${h}\n`), h);
  for (const command of [
    "node .agents/skills/research/scripts/research-library.mjs library .",
    "`rl private <owner/repo>`", "`rl check <library>`", "`rl paths <library> <vars.json>`", "`rl index <library> <vars.json>`",
    "`research-path.mjs <project dir> <library checkout>`", "`node scripts/research-catalogue.mjs .`",
    "`git push origin research/<slug>`", "`gh pr create --repo <owner/repo> --base main --head research/<slug>`",
    "`npx onrails research-library init <folder>`", "`gh repo create <github_owner>/research-library --private --source <folder> --push`",
    "`rl private <owner>/research-library`",
  ]) assert.ok(a.includes(command), command);
  // First setup is intact, after every known-library section.
  const setup = a.slice(a.indexOf(`\n${SETUP}\n`));
  for (const s of SETUP_ONLY) assert.ok(setup.includes(s), `first setup keeps: ${s}`);
  assert.match(setup, /Done when the profile says `offered = true`/);
  assert.doesNotMatch(setup.slice(SETUP.length + 2), /^## /m, "first setup is the last section");
});

test("AC-12281007-5: on both hosts a known library reaches capture, privacy and who publishes, in fewer bytes", () => {
  for (const rel of COPIES) {
    const r = knownPath(read(rel));
    assert.deepEqual(r.problems, [], rel);
    assert.ok(r.bytes < OLD, `${rel}: ${r.bytes} B < ${OLD} B`);
  }
});

test("AC-12281007-5 catches: publishing private evidence, setup before capture, or a lost publish rule", () => {
  const text = read(COPIES[0]);
  const leak = text.replace("- Nothing goes from the library into another repo: no text, no names, no links.\n", "- Link the library pull request from the project's issue.\n");
  assert.notEqual(leak, text);
  assert.ok(knownPath(leak).problems.some((p) => p.includes("privacy")), "dropping the no-export rule is caught");
  const publicFallback = text.replace("Never fall back to a public repo.", "Fall back to a public repo if needed.");
  assert.ok(knownPath(publicFallback).problems.some((p) => p.includes("privacy")), "a public fallback is caught");
  const merge = text.replace(" Never merge it.", " Merge it when the checks pass.");
  assert.ok(knownPath(merge).problems.some((p) => p.includes("publish")), "an agent merging the library pull request is caught");
  // Old layout: first setup ahead of "Who runs it" puts the publish helper rule behind setup.
  const setupAt = text.indexOf(`\n${SETUP}\n`);
  const who = text.indexOf("\n## Who runs it\n");
  assert.ok(who !== -1 && who < setupAt);
  const oldLayout = `${text.slice(0, who + 1)}${text.slice(setupAt + 1)}\n${text.slice(who + 1, setupAt + 1)}`;
  assert.ok(knownPath(oldLayout).problems.includes("known path lacks ## Who runs it"), "setup ahead of Who runs it is caught");
});
