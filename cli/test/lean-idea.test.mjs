// #2741 (slice 4): idea step 4 keeps the one-time accounts question inline and loads the follow-through (a sign-in step per
// account, the [accounts] profile entry and the fixed split) from routing's references/accounts.md only on a yes.
// The tests install the kit a person gets and resolve each path through the entry file's References table, in both
// installed mirrors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const MIRRORS = [".agents/skills", ".claude/skills"];
const SKILL = "idea";
// The entry file's UTF-8 bytes on aimain before #2741 (d595d40c), the same on both mirrors.
const BYTES_BEFORE = 16430;
const REF = "../routing/references/accounts.md";

// The acceptance fixture: what each read resolves to.
const FIXTURE = [
  { case: "routine idea read", special: false, loads: [] },
  { case: "the owner uses multiple accounts", special: true, loads: [REF] },
];

// The walkthrough the entry file no longer carries: a copy left inline would reach every read.
const GONE = [
  "give one \"Setup step for you\" per account to sign it in from their terminal, then write `[accounts]` in the profile",
  "has the questions, the verified commands and the rule: a fixed split by job or project",
];

// What the special case reaches through the indexed reference, in its order. Since #3067 (slice 5) the reference
// opens with the assigned-account path (the rule, then which account owns a job), and setting up reads on from
// "Ask once": the same lines, in the file's current order.
const REACHED = [
  "4. **Other accounts?** While stage 2 draws, ask once whether",
  "# Accounts: a fixed split by job or project",
  "**Never rotate accounts.**",
  "## Which account owns a job",
  "## Ask once",
  "One \"Setup step for you\" (the `ask` skill) per account",
  "## Write the profile",
  "Write one table per account to `[accounts]` in `docs/profile.toml`",
];

// What every read keeps inline: the trigger and the mandatory steps.
const INLINE = [
  "4. **Other accounts?** While stage 2 draws, ask once whether the person uses more than one Claude or Codex account, and which projects or jobs belong to each.",
  "On a yes, load `../routing/references/accounts.md` now and follow it.",
  "On Full, skip it and use this account.",
];

const fits = (when) => when.startsWith("Step 4, more than one account");

/** The References table rows of an entry file, as [path, load when]. */
function references(entry) {
  const table = entry.slice(entry.indexOf("\n## References"));
  return [...table.matchAll(/^\| `([^`]+)` \| ([^|]+) \|$/gm)].map((m) => [m[1], m[2].trim()]);
}

function installed() {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  return dir;
}

/** The instructions a read resolves to: the entry file plus each indexed file whose row fits, for the special case. */
function resolve(dir, root, special) {
  const folder = join(dir, root, SKILL);
  const entry = readFileSync(join(folder, "SKILL.md"), "utf8");
  const loads = special ? references(entry).filter(([, when]) => fits(when)).map(([path]) => path) : [];
  for (const path of loads) assert.ok(existsSync(join(folder, path)), `${root}/${SKILL} indexes ${path}, which is installed`);
  const text = [entry, ...loads.map((path) => readFileSync(join(folder, path), "utf8"))].join("\n");
  return { entry, loads, text };
}

/** The `../` paths a file names, each resolved from the file's own folder. */
function relativeTargets(file) {
  return [...readFileSync(file, "utf8").matchAll(/`(\.\.\/[^`\s]+)`/g)].map((m) => join(dirname(file), m[1]));
}

test("AC-12182009-1: WHEN a worker reads idea without the special task THEN its initial SKILL.md uses fewer bytes and omits the full walkthrough", () => {
  const dir = installed();
  for (const root of MIRRORS) {
    const { entry, loads } = resolve(dir, root, false);
    assert.deepEqual(loads, [], `${root}: a routine read loads no reference`);
    const after = Buffer.byteLength(entry, "utf8");
    assert.ok(after < BYTES_BEFORE, `${root}/${SKILL}/SKILL.md is smaller: ${BYTES_BEFORE} bytes before, ${after} after`);
    for (const line of INLINE) assert.ok(entry.includes(line), `${root}: the entry keeps ${line}`);
    for (const line of GONE) assert.ok(!entry.includes(line), `${root}: ${line} is not in the entry file`);
  }
});

test("AC-12182009-2: WHEN the owner uses multiple accounts THEN the entry point routes to readable instructions preserving the one-time question and the documented routing of account choices", () => {
  const dir = installed();
  for (const root of MIRRORS) {
    const entry = readFileSync(join(dir, root, SKILL, "SKILL.md"), "utf8");
    assert.deepEqual(references(entry).filter(([, when]) => fits(when)).map(([path]) => path), [REF], `${root}: ${REF} is indexed once`);
    for (const c of FIXTURE) {
      const { loads, text } = resolve(dir, root, c.special);
      assert.deepEqual(loads, c.loads, `${root} · ${c.case}: the indexed files it loads`);
      if (!c.special) continue;
      let at = -1;
      for (const line of REACHED) {
        const next = text.indexOf(line, at + 1);
        assert.ok(next > at, `${root} · ${c.case}: ${line} is there, in order`);
        at = next;
      }
    }
    // Every path the reference names resolves in the installed kit: no dangling pointer.
    for (const target of relativeTargets(join(dir, root, SKILL, REF))) assert.ok(existsSync(target), `${root}: ${target} resolves`);
  }
});

// #2739 (slice 2): idea step 0 keeps the first question, the consent rule, the one-prompt path, the level versus risk
// distinction and the recording rule inline, and shows the four-level table from automation's SKILL.md only when the
// kickoff asks for the level. Same installed-kit pattern as above, in both mirrors.
const LEVEL_BYTES_BEFORE = 16408; // idea/SKILL.md UTF-8 bytes on aimain before #2739 slice 2 (5ffa4931), both mirrors
const LEVEL_REF = "../automation/SKILL.md";
const levelFits = (when) => when.startsWith("Step 0, the kickoff asks for the automation level");

// What every kickoff read keeps inline, in step 0.
const LEVEL_INLINE = [
  "**Then ask the first question: the automation level** (see `automation`). Load `../automation/SKILL.md` and show its four-level table",
  "*the automation level is how much agents do without you; the risk dial is how careful each merge is.*",
  "On Full in the person's own words (in the pitch, or earlier in the chat), don't ask: quote those words.",
  "*\"Your profile suggests Full automation. Use Full for this project? (yes/no)\"*",
  "The profile alone is never the person's answer.",
  "**One prompt on Full automation.**",
  "Write the answer to `kickoff/decisions.md` as a row: the level, the person's exact words in quotes, originator `person`.",
  "**The level reaches main before any pull request** (#1008).",
];

// The table rows the entry file no longer carries.
const LEVEL_GONE = ["| **Hands-on** |", "| **Full automation** |", "| **Custom** |", "Show this table first"];

// What the level step reaches through the indexed file, in its order.
const LEVEL_REACHED = [
  "**Then ask the first question: the automation level** (see `automation`).",
  "- **The automation level** says how much agents do without you",
  "- **The risk dial** says how careful each merge is",
  "## The four levels",
  "| **Recommended** (default) |",
  "| **Full automation** |",
  "| **Hands-on** |",
  "| **Custom** |",
];

test("AC-12181922-1: WHEN the kickoff asks for an automation level THEN the installed skill points to the existing automation skill's four-level table with Recommended, Full, Hands-on and Custom", () => {
  const dir = installed();
  for (const root of MIRRORS) {
    const folder = join(dir, root, SKILL);
    const entry = readFileSync(join(folder, "SKILL.md"), "utf8");
    const rows = references(entry).filter(([, when]) => levelFits(when)).map(([path]) => path);
    assert.deepEqual(rows, [LEVEL_REF], `${root}: ${LEVEL_REF} is indexed once for the level step`);
    const target = join(folder, LEVEL_REF);
    assert.ok(existsSync(target), `${root}: ${LEVEL_REF} is installed`);
    const text = [entry, readFileSync(target, "utf8")].join("\n");
    let at = -1;
    for (const line of LEVEL_REACHED) {
      const next = text.indexOf(line, at + 1);
      assert.ok(next > at, `${root}: ${line} is there, in order`);
      at = next;
    }
    // The four-level table's own pointers still resolve: no dangling link from the destination.
    for (const ref of ["full-kickoff.md", "full.md", "who-reads-it.md"]) {
      assert.ok(existsSync(join(dirname(target), "references", ref)), `${root}: automation/references/${ref} resolves`);
    }
  }
});

test("AC-12181922-2: WHEN the agent handles the rest of the kickoff after a choice THEN the default read omits the level table and keeps the first question, consent, one-prompt path, level versus risk and the recording rule", () => {
  const dir = installed();
  for (const root of MIRRORS) {
    const entry = readFileSync(join(dir, root, SKILL, "SKILL.md"), "utf8");
    const after = Buffer.byteLength(entry, "utf8");
    assert.ok(after < LEVEL_BYTES_BEFORE, `${root}/${SKILL}/SKILL.md is smaller: ${LEVEL_BYTES_BEFORE} bytes before, ${after} after`);
    for (const line of LEVEL_INLINE) assert.ok(entry.includes(line), `${root}: the entry keeps ${line}`);
    for (const line of LEVEL_GONE) assert.ok(!entry.includes(line), `${root}: ${line} is not in the entry file`);
    // A distinctive detail lives only in the destination.
    const automation = readFileSync(join(dir, root, "automation", "SKILL.md"), "utf8");
    assert.ok(automation.includes("Whatever the switches say."), `${root}: the Custom row is in automation`);
    assert.ok(!entry.includes("Whatever the switches say."), `${root}: the Custom row is not in idea`);
  }
});
