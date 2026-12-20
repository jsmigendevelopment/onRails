// #3253 slice 1: references/full-pr.md, the builder's update on Full as a pull request, says the same in fewer bytes.
// The test walks a realistic builder prompt and a nearby alternative (npx can't reach the registry) through the entry
// file's References table, in both host copies, from the repo source, and checks that the branch, update, checks and
// handoff steps survive in order with the no-release limit, while the entry keeps the route's trigger.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const HOSTS = [".agents/skills", ".claude/skills"];
const SKILL = "update";
const REF = "references/full-pr.md";
const FALLBACK = "references/registry-fallback.md";
// UTF-8 bytes of references/full-pr.md on aimain before #3253 slice 1 (dd4b7531), the same on both hosts.
const REF_BYTES_BEFORE = 811;

const read = (host, path) => readFileSync(`${ROOT}${host}/${SKILL}/${path}`, "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");

// Everything the builder needs, in the order it acts on it.
const STEPS = [
  "## On Full, as a pull request",
  "Never cut a release: no version bump, tag or publish.",
  "1. Branch from a fresh `origin/main`: `feat/<n>-update-onrails`",
  "the loop's \"Update onRails to <version>\" issue",
  "2. Run the update for this project only, from a new temp folder outside it:",
  "`(cd \"$(mktemp -d /tmp/onrails-update.XXXXXX)\" && npx --yes onrails@latest update \"<project root>\")`",
  "Leave out `--all`: plugins and global skills",
  "3. Run the project's checks, commit what changed, and open the pull request with `Closes #<n>`.",
  "Normal review, plus the weakening review if `AGENTS.md`, `.agents/` or `.claude/` changed.",
  "4. Kept files (`.onrails-new`)? Merge them by hand in the same pull request, as `join` does.",
];

/** The References table rows of the entry file, as [path, load when]. */
const references = (entry) =>
  [...entry.slice(entry.indexOf("\n## References")).matchAll(/^\| `([^`]+)` \| ([^|]+) \|$/gm)].map((m) => [m[1], m[2].trim()]);

// A realistic Full prompt and a nearby one where npx fails, with the phrase each matches in the "Load when" column.
const PROMPTS = [
  { prompt: "Build #412 \"Update onRails to 0.9.1\": we're on Full and plan said pr", match: "on Full as a pull request", loads: [REF] },
  { prompt: "/update: npx can't reach the registry from this machine", match: "can't reach the registry", loads: [FALLBACK] },
];
const routes = (entry, { match }) => references(entry).filter(([, when]) => when.includes(match)).map(([path]) => path);

/** Problems with the Full path, or [] when the builder can act on it with the no-release limit. */
function problems(ref) {
  const out = [];
  let at = -1;
  for (const line of STEPS) {
    const next = ref.indexOf(line, at + 1);
    if (next < 0) out.push(`missing: ${line}`);
    else at = next;
  }
  if (/--all\)`/.test(ref)) out.push("the update command carries --all");
  return out;
}

test("AC-12-1: WHEN the update plan calls for a PR on Full THEN the existing branch, verification and reporting steps survive with the no-release limit", () => {
  for (const host of HOSTS) {
    const entry = read(host, "SKILL.md");
    for (const p of PROMPTS) assert.deepEqual(routes(entry, p), p.loads, `${host} · ${p.prompt}`);
    assert.deepEqual(problems(read(host, REF)), [], `${host}: the Full path is complete`);
  }
});

test("AC-12-1 nearby alternative: the entry keeps the route's trigger, and the fallback path loads no Full steps", () => {
  for (const host of HOSTS) {
    const entry = read(host, "SKILL.md");
    assert.match(entry, /`coordinate` and `\/back` start this when `plan` says `pr`/, `${host}: who starts it and when`);
    assert.match(entry, /One builder does it: load `references\/full-pr\.md`/);
    assert.match(entry, /A major release is never opened this way/);
    assert.doesNotMatch(read(host, FALLBACK), /feat\/<n>-update-onrails|Closes #<n>/, `${host}: the fallback carries no Full step`);
  }
});

test("AC-12-1: the Full task reads fewer UTF-8 bytes than the aimain baseline, separate from startup", () => {
  for (const host of HOSTS) {
    const entry = bytes(read(host, "SKILL.md"));
    const ref = bytes(read(host, REF));
    assert.ok(ref < REF_BYTES_BEFORE, `${host}/${SKILL}/${REF}: ${REF_BYTES_BEFORE} B before, ${ref} after`);
    // Task bytes: the entry file the builder is already in, plus the reference. Startup bytes never include either.
    assert.ok(entry + ref < entry + REF_BYTES_BEFORE, `${host}: task ${entry + REF_BYTES_BEFORE} B before, ${entry + ref} after`);
  }
});

test("AC-12-1: both host copies of the reference are identical", () => {
  assert.equal(read(HOSTS[1], REF), read(HOSTS[0], REF));
});

test("AC-12-1 catches: a shorter path that drops a required step or the no-release limit, or adds --all", () => {
  const ref = read(HOSTS[0], REF);
  for (const line of STEPS) {
    const shorter = ref.replace(line, "");
    assert.ok(bytes(shorter) < bytes(ref));
    assert.ok(problems(shorter).includes(`missing: ${line}`), `dropping "${line}" is caught`);
  }
  const widened = ref.replace("update \"<project root>\")`", "update \"<project root>\" --all)`");
  assert.ok(problems(widened).includes("the update command carries --all"), "an update with --all is caught");
});

test("AC-12-1 catches: differing host copies", () => {
  const ref = read(HOSTS[0], REF);
  const drifted = ref.replace("Never cut a release", "Avoid a release");
  assert.notEqual(drifted, ref);
  assert.throws(() => assert.equal(drifted, ref));
});
