import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

// The checked-in plugin CLI carries the bundled core kit, so this installs what a person gets.
const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
// join/SKILL.md on aimain f281f454, before step 4 moved into references/conventions.md (#2584).
const BEFORE_BYTES = 11913;
const REFERENCE = "references/conventions.md";
// The comparison's choices, which must arrive whole with the reference and never stay behind in the entry file.
const CHOICES = [
  "| Area | Theirs | Ours | Recommendation |",
  "**keep theirs, adopt ours, or merge.**",
  'take your recommendation for every row and record it as "AI pick, not reviewed"',
  '"Conventions this repo keeps" in `docs/architecture.md`',
  "the pick to confirm, not a question",
  "**Never silently switch a repo to the kit's conventions.**",
];

/** The text of each numbered step in a SKILL.md, keyed by its number. */
function steps(text) {
  const out = new Map();
  for (const m of text.matchAll(/^(\d+)\. ([\s\S]*?)(?=^\d+\. |^## )/gm)) out.set(Number(m[1]), m[2]);
  return out;
}

/** Backticked paths in the References table's File column, resolved against the skill folder. */
function indexed(skillDir, text) {
  const table = text.split(/^## References$/m)[1]?.split(/^## /m)[0] ?? "";
  return [...table.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => posix.join(skillDir, m[1]));
}

test("AC-2584-1: WHEN an initial repository inspection advances to the comparison step THEN the comparison procedure first enters context at step 4 with its existing choices intact", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills", ".claude/skills"]) {
    const skillDir = `${root}/join`;
    const entryPath = `${skillDir}/SKILL.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const reference = `${skillDir}/${REFERENCE}`;

    assert.ok(indexed(skillDir, entry).includes(reference), `${entryPath} indexes ${REFERENCE}`);
    for (const target of indexed(skillDir, entry)) assert.ok(exists(dir, target), `${entryPath} indexes ${target}, which is installed`);

    const byStep = steps(entry);
    assert.match(byStep.get(4) ?? "", /^\*\*Compare conventions\.\*\* Open `references\/conventions\.md` now/, `${entryPath} step 4 opens the reference`);
    for (const [n, body] of byStep) if (n !== 4) assert.ok(!body.includes(REFERENCE), `${entryPath} step ${n} does not load the comparison early`);
    assert.match(byStep.get(1) ?? "", /\*\*Read before you run\.\*\*/, `${entryPath} keeps the read-before-run step`);

    const body = readFileSync(`${dir}/${reference}`, "utf8");
    for (const choice of CHOICES) {
      assert.ok(body.includes(choice), `${reference} keeps: ${choice}`);
      assert.ok(!entry.includes(choice), `${entryPath} has no eager copy of: ${choice}`);
    }
    const bytes = Buffer.byteLength(entry, "utf8");
    assert.ok(bytes < BEFORE_BYTES, `${entryPath} is ${bytes} B, under the ${BEFORE_BYTES} B before the move`);
  }
});

// join/SKILL.md on aimain 581c03f4, before step 9's procedure moved into references/keys-and-accounts.md (#2682).
const KEYS_BEFORE_BYTES = 10992;
const KEYS = "references/keys-and-accounts.md";
// Step 9's procedure, which must arrive whole with the reference and never stay behind in the entry file.
const KEYS_PROCEDURE = [
  "`pnpm connect --dry-run` shows what's set, by name",
  "the person signs in with `gcloud auth login` in their own terminal",
  "`push-secrets.mjs --dry-run --cloud-run` shows what's missing, by name",
  'On Full, don\'t offer: run "Keys on Full" in `secrets` for each missing key',
  "`routing`'s `references/accounts.md` has the questions",
  "On Full, don't ask: use `[accounts]` from the profile, or none",
];
// The checks every path through step 9 keeps in the entry file, so no reader skips them.
const KEYS_TRIGGER = [
  /^\*\*Keys and accounts\.\*\* Before any building, open `secrets` and `references\/keys-and-accounts\.md` now/,
  /by name only, never a value/,
  /Go service \(`go\.mod`\)/,
  /"Waiting on you" in `docs\/state\.md` as a 🛑 blocker for the deploy/,
  /other accounts/,
];

test("AC-2682-1: WHEN the installed join instructions are followed for the initial repository map and for the keys and accounts step THEN only the latter path loads the full reference and both paths retain their required steps", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills", ".claude/skills"]) {
    const skillDir = `${root}/join`;
    const entryPath = `${skillDir}/SKILL.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const reference = `${skillDir}/${KEYS}`;

    assert.ok(indexed(skillDir, entry).includes(reference), `${entryPath} indexes ${KEYS}`);
    for (const target of indexed(skillDir, entry)) assert.ok(exists(dir, target), `${entryPath} indexes ${target}, which is installed`);

    const byStep = steps(entry);
    for (const [n, body] of byStep) if (n !== 9) assert.ok(!body.includes(KEYS), `${entryPath} step ${n} does not load the keys reference`);
    const map = byStep.get(2) ?? "";
    assert.match(map, /^\*\*Map it\.\*\*/, `${entryPath} keeps the map step`);
    for (const duty of ["`docs/map.md`", "where the risky areas are", "--mark-read"]) assert.ok(map.includes(duty), `${entryPath} step 2 keeps ${duty}`);
    for (const check of KEYS_TRIGGER) assert.match(byStep.get(9) ?? "", check, `${entryPath} step 9 keeps ${check}`);

    const body = readFileSync(`${dir}/${reference}`, "utf8");
    for (const line of KEYS_PROCEDURE) {
      assert.ok(body.includes(line), `${reference} keeps: ${line}`);
      assert.ok(!entry.includes(line), `${entryPath} has no eager copy of: ${line}`);
    }
    const bytes = Buffer.byteLength(entry, "utf8");
    assert.ok(bytes < KEYS_BEFORE_BYTES, `${entryPath} is ${bytes} B, under the ${KEYS_BEFORE_BYTES} B before the move`);
  }
});

// join/SKILL.md on aimain b720cc84, before step 8's kit-copy detail moved into references/kit-copies.md (#2737 slice 1).
const COPIES_BEFORE_BYTES = 10182;
const COPIES = "references/kit-copies.md";
// The file names, old and new, and the comparison procedure: only in the reference, never in the entry file.
const COPIES_DETAIL = [
  "| `AGENTS.onrails.md` | `AGENTS.kit.md` |",
  "| `*.onrails-new` | `*.kit-new` |",
  "| `.codex/config.onrails.toml` | `.codex/config.kit.toml` |",
  "Look for both names, and treat the older ones the same way.",
  "**The other copies.** List each one the kit left next to the person's files",
];
// The rules every onboarding run keeps in step 8, collision or not.
const COPIES_RULES = [
  /^\*\*One short `AGENTS\.md`\.\*\*/,
  /merge the kit's standing rules, the always-stop list and the commands table into it\. Don't overwrite it\./,
  /Kit copies next to the person's files\? Open `references\/kit-copies\.md` now/,
  /Show the person the diff before you commit\./,
];

test("AC-12181911-1/2: WHEN step 8 finds existing instructions or kit copies THEN the reference holds the file names and procedure, and a run without them keeps the merge, standing-rules and show-the-diff rules", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills", ".claude/skills"]) {
    const skillDir = `${root}/join`;
    const entryPath = `${skillDir}/SKILL.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const reference = `${skillDir}/${COPIES}`;

    assert.ok(indexed(skillDir, entry).includes(reference), `${entryPath} indexes ${COPIES}`);
    for (const target of indexed(skillDir, entry)) assert.ok(exists(dir, target), `${entryPath} indexes ${target}, which is installed`);

    const byStep = steps(entry);
    for (const [n, body] of byStep) if (n !== 8) assert.ok(!body.includes(COPIES), `${entryPath} step ${n} does not load the kit-copies reference`);
    for (const rule of COPIES_RULES) assert.match(byStep.get(8) ?? "", rule, `${entryPath} step 8 keeps ${rule}`);

    const body = readFileSync(`${dir}/${reference}`, "utf8");
    for (const line of COPIES_DETAIL) {
      assert.ok(body.includes(line), `${reference} keeps: ${line}`);
      assert.ok(!entry.includes(line), `${entryPath} has no eager copy of: ${line}`);
    }
    for (const name of ["AGENTS.kit.md", "*.kit-new", ".codex/config.kit.toml"]) assert.ok(!entry.includes(name), `${entryPath} leaves ${name} to the reference`);
    assert.match(body, /merge that in: the kit's standing rules, the always-stop list and the commands table\. Then delete the copy\./, `${reference} keeps the merge-then-delete step`);
    assert.match(body, /Show the person the `AGENTS\.md` diff and the list before you commit\./, `${reference} ends by showing the diff`);
    const bytes = Buffer.byteLength(entry, "utf8");
    assert.ok(bytes < COPIES_BEFORE_BYTES, `${entryPath} is ${bytes} B, under the ${COPIES_BEFORE_BYTES} B before the move`);
  }
});

// join/SKILL.md on aimain d595d40, before step 0's levels table moved into references/automation-choice.md (#2742 slice 4).
const LEVELS_BEFORE_BYTES = 10182;
const LEVELS = "references/automation-choice.md";
// The table and examples shown at step 0, which must arrive whole with the reference and never stay behind in the entry file.
const LEVELS_TABLE = [
  "| **Recommended** (default) | Run the loop. Build, review and merge small and normal changes. Deploy to test. |",
  "| **Full automation** | Everything, risky changes too, plus overnight. Never the always-stop list. | Answer blockers only. |",
  "| **Hands-on** | Plan, write issues, build one issue when you ask. | Open and merge every pull request. |",
  "| **Custom** | You set each switch. | |",
  "*the automation level is how much agents do without you; the risk dial is how careful each merge is.*",
];
// What the reference keeps: the first-question ordering, Full handling and the choices for an existing project.
const LEVELS_DETAILS = [
  /It is the first question of `\/join`: ask it before the voice question and before step 1/,
  /`\[defaults\] automation` is the suggested pick/,
  /recommend Hands-on or Recommended, never Full/,
  /Full chosen\? Follow step 0's "Full chosen\? Put it on main first" bullet/,
  /Write the answer into `docs\/stack\.md` in step 7/,
];
// The mandatory steps that stay in the entry file's step 0, so no reader skips them.
const LEVELS_TRIGGER = [
  /^\*\*Ask the automation level first\*\* \(see `automation`\)\. Open `references\/automation-choice\.md` now/,
  /recommend Hands-on or Recommended, never Full\. Write it into `docs\/stack\.md` in step 7\./,
  /\*\*Full chosen\? Put it on main first\*\* \(#1008\)/,
  /Decision text reads `Full automation: "<their exact words>"`/,
  /`human-approved` label/,
  /\*\*Then ask once, if `node \.agents\/skills\/ask\/scripts\/voice\.mjs` prints `input: unset`:\*\*/,
];

test("AC-12182014-1 and AC-12182014-2: WHEN join is read without presenting the levels THEN the entry is smaller with no table, and WHEN onboarding presents them THEN step 0 routes to a reference with the ordering, Full handling and existing-project choices", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills", ".claude/skills"]) {
    const skillDir = `${root}/join`;
    const entryPath = `${skillDir}/SKILL.md`;
    const entry = readFileSync(`${dir}/${entryPath}`, "utf8");
    const reference = `${skillDir}/${LEVELS}`;

    // AC-2: the indexed path resolves, only step 0 loads it, and step 0 keeps its mandatory steps.
    assert.ok(indexed(skillDir, entry).includes(reference), `${entryPath} indexes ${LEVELS}`);
    for (const target of indexed(skillDir, entry)) assert.ok(exists(dir, target), `${entryPath} indexes ${target}, which is installed`);
    const byStep = steps(entry);
    for (const check of LEVELS_TRIGGER) assert.match(byStep.get(0) ?? "", check, `${entryPath} step 0 keeps ${check}`);
    for (const [n, body] of byStep) if (n !== 0) assert.ok(!body.includes(LEVELS), `${entryPath} step ${n} does not load the levels reference`);
    const body = readFileSync(`${dir}/${reference}`, "utf8");
    for (const detail of LEVELS_DETAILS) assert.match(body, detail, `${reference} keeps ${detail}`);

    // AC-1: the table moved whole, none of it stays inline, and the entry file is smaller.
    for (const row of LEVELS_TABLE) {
      assert.ok(body.includes(row), `${reference} keeps: ${row}`);
      assert.ok(!entry.includes(row), `${entryPath} has no eager copy of: ${row}`);
    }
    assert.ok(!/^\| Level \| Agents do \| You do \|$/m.test(entry), `${entryPath} has no levels table`);
    const bytes = Buffer.byteLength(entry, "utf8");
    assert.ok(bytes < LEVELS_BEFORE_BYTES, `${entryPath} is ${bytes} B, under the ${LEVELS_BEFORE_BYTES} B before the move`);
  }
});
