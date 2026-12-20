// #3253 slice 3: references/release-versions.md, the coordinator's post-release fleet comparison, says the same in
// fewer bytes. The test walks a realistic coordinator prompt and a nearby single-project update through the entry
// file's References table, in both host copies, from the repo source, and checks that the once-per-release rule and
// the isolated comparison command stay in the reference while a single update never loads it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const HOSTS = [".agents/skills", ".claude/skills"];
const SKILL = "update";
const REF = "references/release-versions.md";
// UTF-8 bytes of references/release-versions.md on aimain before #3253 (1f6a2cdf), the same on both hosts.
const REF_BYTES_BEFORE = 661;

const read = (host, path) => readFileSync(`${ROOT}${host}/${SKILL}/${path}`, "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");

// Everything the comparison needs, in the order the reader acts on it.
const STEPS = [
  "# After a release: which apps are behind",
  "Coordinator only",
  "once per new onRails release",
  "a single project's `/update` never runs it",
  "From a new temp folder outside any project",
  "`npx --yes onrails@latest versions --min <new version>`",
  "`.onrails.json` on its default branch over `gh api`",
  "`ok`, `behind` or `unknown (<why>)` per repo",
  "`--repos owner/a,owner/b`, else `[family] repos` in `~/.onrails/config.toml`, never this repo",
  "The output names private apps: keep it out of issues, comments and commits.",
  "File nothing per app",
  "each app's own `/back` offers its update pull request",
];
// A single update's own command, which the comparison must never carry or run.
const UPDATE_ONLY = ["update \"<project root>\"", "--all", "--dry-run"];

/** The References table rows of the entry file, as [path, load when]. */
const references = (entry) =>
  [...entry.slice(entry.indexOf("\n## References")).matchAll(/^\| `([^`]+)` \| ([^|]+) \|$/gm)].map((m) => [m[1], m[2].trim()]);

// The prompts: a realistic coordinator one and a nearby single-project update, with what each should load.
const PROMPTS = [
  { prompt: "onRails 0.9.0 just shipped: which of our apps are behind it?", who: "coordinator", event: "release", loads: [REF] },
  { prompt: "/update: bring this project's onRails to the latest", who: "builder", event: "release", loads: [] },
];
const routes = (entry, { who, event }) =>
  references(entry).filter(([, when]) => when.toLowerCase().includes(who) && when.includes(event)).map(([path]) => path);

/** Problems with the comparison path, or [] when the reader can act on it and it stays apart from a single update. */
function problems(ref) {
  const out = [];
  let at = -1;
  for (const line of STEPS) {
    const next = ref.indexOf(line, at + 1);
    if (next < 0) out.push(`missing: ${line}`);
    else if (next < at) out.push(`out of order: ${line}`);
    else at = next;
  }
  for (const word of UPDATE_ONLY) if (ref.includes(word)) out.push(`carries a single update: ${word}`);
  return out;
}

test("AC-12-3: WHEN a coordinator compares installed versions after release THEN the once-per-release rule and isolated comparison command stay distinct from a single update", () => {
  for (const host of HOSTS) {
    const entry = read(host, "SKILL.md");
    for (const p of PROMPTS) assert.deepEqual(routes(entry, p), p.loads, `${host} · ${p.prompt}: loads ${p.loads.join(", ") || "no release reference"}`);
    assert.deepEqual(problems(read(host, REF)), [], `${host}: the comparison path is complete`);
  }
});

test("AC-12-3 nearby alternative: a single project's update keeps its own command in the entry file, without the comparison", () => {
  for (const host of HOSTS) {
    const entry = read(host, "SKILL.md");
    assert.match(entry, /npx --yes onrails@latest update "<project root>" --all --dry-run/);
    assert.doesNotMatch(entry, /versions --min|File nothing per app/, `${host}: no eager copy of the comparison`);
    assert.match(entry, /\| `references\/release-versions\.md` \| You're the coordinator and a new onRails release just went out/);
  }
});

test("AC-12-3: the comparison task reads fewer UTF-8 bytes than the aimain baseline, separate from startup", () => {
  for (const host of HOSTS) {
    const entry = bytes(read(host, "SKILL.md"));
    const ref = bytes(read(host, REF));
    assert.ok(ref < REF_BYTES_BEFORE, `${host}/${SKILL}/${REF}: ${REF_BYTES_BEFORE} B before, ${ref} after`);
    // Task bytes: the entry file the reader is already in, plus the reference. Startup bytes never include either.
    assert.ok(entry + ref < entry + REF_BYTES_BEFORE, `${host}: task ${entry + REF_BYTES_BEFORE} B before, ${entry + ref} after`);
  }
});

test("AC-12-3: both host copies of the reference are identical", () => {
  assert.equal(read(HOSTS[1], REF), read(HOSTS[0], REF));
});

test("AC-12-3 catches: a shorter path that drops a required rule or choice, or merges in a single update", () => {
  const ref = read(HOSTS[0], REF);
  for (const line of STEPS) {
    const shorter = ref.replace(line, "");
    assert.ok(bytes(shorter) < bytes(ref));
    assert.ok(problems(shorter).includes(`missing: ${line}`), `dropping "${line}" is caught`);
  }
  const merged = `${ref}\nThen run \`npx --yes onrails@latest update "<project root>" --all\` here.\n`;
  assert.ok(problems(merged).some((p) => p.startsWith("carries a single update")), "a single update folded in is caught");
});

test("AC-12-3 catches: differing host copies", () => {
  const ref = read(HOSTS[0], REF);
  const drifted = ref.replace("once per new onRails release", "after each onRails release");
  assert.notEqual(drifted, ref);
  assert.throws(() => assert.equal(drifted, ref));
});
