// #1506: decision-signoff.mjs fails a range that adds a decision with no PM or CTO sign-off. Each run is a throwaway
// repo whose main commit holds the coordinate scripts, as main's checkout does, and a branch on top.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { safeEnv } from "./helpers.mjs";
import { SCRIPTS, checkout, git } from "./pr-rules-fakes.mjs";

const SCRIPT = fileURLToPath(new URL(`../../${SCRIPTS}/decision-signoff.mjs`, import.meta.url));
const TABLE_HEAD = "# Decisions\n\n| # | Date | Decision | Options considered | Why | Originator |\n|---|---|---|---|---|---|\n";
const OLD_ROW = "| 1 | 2026-11-25 | Old. | a; b | Why. | AI pick, not reviewed |\n";
const OLD_ID = "7-1";
const OLD_FILE = `# Decision ${OLD_ID}\n\n- **Date:** 2026-11-30\n- **Decision:** Old.\n- **Why:** Old.\n- **Originator:** AI pick, not reviewed.\n`;

/** A decision file's text, with `signOff` as its last line, or none when it's null. */
const decision = (id, signOff) => `# Decision ${id}\n\n- **Date:** 2026-12-03\n- **Decision:** New.\n- **Options considered:** a; b.\n- **Why:** Because.\n- **Originator:** person (the owner).\n${signOff === null ? "" : `${signOff}\n`}`;

function write(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    if (text === null) rmSync(join(dir, path));
    else mkdirSync(dirname(join(dir, path)), { recursive: true }), writeFileSync(join(dir, path), text);
  }
}

/** Main holds the scripts, an existing decision file and table; the branch writes `files` ({ path: text or null }). */
function repo(files, { main = {} } = {}) {
  const dir = checkout();
  git(dir, "branch", "-M", "main");
  copyFileSync(SCRIPT, join(dir, SCRIPTS, "decision-signoff.mjs"));
  write(dir, { "docs/decisions.md": TABLE_HEAD + OLD_ROW, "docs/decisions/7-1.md": OLD_FILE, ...main });
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "main decisions");
  git(dir, "switch", "-q", "-c", "feat/9-x");
  write(dir, files);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "--allow-empty", "-m", "branch");
  return dir;
}

const signoff = (dir, args = ["main", "HEAD"]) =>
  spawnSync(process.execPath, [join(dir, SCRIPTS, "decision-signoff.mjs"), ...args], { cwd: dir, encoding: "utf8", env: safeEnv() });

test("AC-1506-1: WHEN a pull request adds a decision file with a PM or CTO sign-off line THEN the check passes", () => {
  const dir = repo({
    "docs/decisions/9-1.md": decision("9-1", "- **Signed off:** PM session_01ABCdef"),
    "docs/decisions/9-2.md": decision("9-2", "- **Signed off:**   CTO   session_02xyz ."),
    "docs/decisions.md": TABLE_HEAD + OLD_ROW + "| 2 | 2026-12-03 | New. | a; b | Why. | person · Signed off: PM session_03 |\n| 3 | 2026-12-03 | A \\| pipe. | a; b | Why. | Signed off: CTO s_9. |\n",
  });
  const r = signoff(dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /2 added decision files and 2 added rows, each signed off by a PM or CTO/);
});

test("AC-1506-2: WHEN a pull request adds a decision file or row with no sign-off line, or a builder's sign-off THEN the check fails and names the file or row", () => {
  const cases = {
    "docs/decisions/9-1.md": [decision("9-1", null), /no `- \*\*Signed off:\*\* PM <session>`/],
    "docs/decisions/9-2.md": [decision("9-2", "- **Signed off:** builder session_04"), /names "builder", not PM or CTO/],
    "docs/decisions/9-3.md": [decision("9-3", "- **Signed off:** PM builder-1506"), /names a builder's session \(builder-1506\)/],
    "docs/decisions/9-4.md": [decision("9-4", "- **Signed off:** PM"), /names PM with no session/],
    "docs/decisions/9-5.md": [decision("9-5", "- **Signed off:** pm session_05"), /names "pm", not PM or CTO/],
    "docs/decisions/9-6.md": [decision("9-6", "- **Signed off:** PM session_06 and more"), /the sign-off isn't `PM <session>` or `CTO <session>`/],
    "docs/decisions/9-7.md": [`- **Signed off:** PM session_07\n${decision("9-7", null)}`, /comes before the Originator line/],
    "docs/decisions/9-8.md": [decision("9-8", "- **Signed off:** PM s_1\n- **Signed off:** CTO s_2"), /2 sign-off lines/],
    "docs/decisions/9-9.md": [decision("9-9", "<!--\n- **Signed off:** PM session_09\n-->"), /no `- \*\*Signed off:\*\* PM <session>`/],
    "docs/decisions/9-10.md": [decision("9-10", "```\n- **Signed off:** PM session_10\n```"), /no `- \*\*Signed off:\*\* PM <session>`/],
    "docs/decisions/sub/9-11.md": [decision("9-11", null), /no `- \*\*Signed off:\*\*/],
    "docs/decisions/9-12.md": [decision("9-12", "- **signed off:** PM session_12"), /no `- \*\*Signed off:\*\*/],
    "docs/Decisions/9-13.md": [decision("9-13", null), /no `- \*\*Signed off:\*\*/],
    "docs/decisions/9-14.txt": [decision("9-14", "- **Signed off:** PM session_14"), /not a \.md file/],
  };
  const files = Object.fromEntries(Object.entries(cases).map(([path, [text]]) => [path, text]));
  const rows = ["| 2 | 2026-12-03 | New. | a; b | Why. | person |", "| 3 | 2026-12-03 | New. | a; b | Why. | person · Signed off: PM build-7 |",
    "| 4 | 2026-12-03 | New. | Why. | person · Signed off: PM session_4 |", "| 6 | 2026-12-03 | New. | a; b | Signed off: PM session_6 | person |",
    "| 7 | 2026-12-03 | New. | a; b | Why. | person Signed off: PM session_7 |"].join("\n") + "\n";
  const r = signoff(repo({ ...files, "docs/decisions.md": TABLE_HEAD + OLD_ROW + rows }));
  assert.equal(r.status, 1, r.stdout);
  for (const [path, [, why]] of Object.entries(cases)) {
    const line = r.stderr.split("\n").find((l) => l.includes(`${path}:`));
    assert.ok(line, `${path} is named`);
    assert.match(line, why, path);
  }
  assert.match(r.stderr, /docs\/decisions\.md row 2: its last cell doesn't end with `· Signed off: PM <session>`/);
  assert.match(r.stderr, /docs\/decisions\.md row 3: the sign-off names a builder's session \(build-7\)/);
  assert.match(r.stderr, /docs\/decisions\.md row 4: it has 5 cells, and its header has 6/);
  assert.match(r.stderr, /docs\/decisions\.md row 6: its last cell doesn't end with/);
  assert.match(r.stderr, /docs\/decisions\.md row 7: its last cell doesn't end with/);
});

test("AC-1506-2: WHEN a symlink lands under docs/decisions THEN the check fails and names it", () => {
  const dir = repo({});
  symlinkSync("7-1.md", join(dir, "docs/decisions/9-1.md"));
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "link");
  const r = signoff(dir);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /docs\/decisions\/9-1\.md: a symlink/);
});

test("AC-1506-2: WHEN a row is added to a docs/decisions.md spelled in another case THEN the check fails and names the row", () => {
  const r = signoff(repo({ "Docs/Decisions.md": `${TABLE_HEAD}| 5 | 2026-12-03 | New. | a; b | Why. | person |\n` }));
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /Docs\/Decisions\.md row 5: its last cell doesn't end with `· Signed off: PM <session>`/);
});

test("AC-1506-2: WHEN a rename or copy lands a new decision file with no sign-off THEN the check fails and names it", () => {
  const renamed = signoff(repo({ "docs/decisions/7-1.md": null, "docs/decisions/9-1.md": OLD_FILE }));
  assert.equal(renamed.status, 1, renamed.stdout);
  assert.match(renamed.stderr, /docs\/decisions\/9-1\.md: no `- \*\*Signed off:\*\*/);
  const copied = signoff(repo({ "docs/decisions/9-2.md": OLD_FILE }));
  assert.equal(copied.status, 1, copied.stdout);
  assert.match(copied.stderr, /docs\/decisions\/9-2\.md: /);
});

test("AC-1506-7: WHEN a pull request changes only existing decision files' other lines, or adds no decision THEN the check passes", () => {
  const edited = signoff(repo({
    "docs/decisions/7-1.md": OLD_FILE.replace("- **Why:** Old.", "- **Why:** Old, with a fixed typo."),
    "docs/decisions.md": `${TABLE_HEAD}${OLD_ROW}\n<!-- decisions-table-end -->\n`,
  }));
  assert.equal(edited.status, 0, edited.stderr);
  assert.match(edited.stdout, /0 added decision files and 0 added rows/);
  const deleted = signoff(repo({ "docs/decisions/7-1.md": null }));
  assert.equal(deleted.status, 0, deleted.stderr);
  const none = signoff(repo({ "src/a.mjs": "export const a = 1;\n" }));
  assert.equal(none.status, 0, none.stderr);
});

test("AC-1506-8: WHEN the commit range can't be read THEN the check exits 2, never 0", () => {
  const dir = repo({ "docs/decisions/9-1.md": decision("9-1", "- **Signed off:** PM session_01") });
  for (const args of [["main", "no-such-ref"], ["no-such-ref", "HEAD"], ["main"], ["main", "HEAD", "extra"], ["--output=x", "HEAD"], ["main", "HEAD~9"]]) {
    const r = signoff(dir, args);
    assert.equal(r.status, 2, `${args.join(" ")}: ${r.stdout}${r.stderr}`);
  }
  // No merge base, as a shallow-history gap leaves: an orphan history shares no commit with main.
  const empty = git(dir, "hash-object", "-w", "-t", "tree", "/dev/null").trim();
  git(dir, "branch", "lone", git(dir, "commit-tree", empty, "-m", "lone").trim());
  const gap = signoff(dir, ["main", "lone"]);
  assert.equal(gap.status, 2, gap.stdout);
  assert.match(gap.stderr, /no merge base of main and lone/);
});

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const read = (path) => readFileSync(join(REPO, path), "utf8");
const FULL = ".agents/skills/automation/references/full.md";
const AUTOMATION = ".agents/skills/automation/SKILL.md";

test("AC-1506-4: WHEN the automation Full rule is read THEN builders are excluded from \"AI pick, not reviewed\"", () => {
  const full = read(FULL);
  assert.match(full, /2\. \*\*Record\*\* it as "AI pick, not reviewed" \(a PM or CTO only, below\):/);
  assert.match(full, /\*\*Builders never pick \(#1506\)\.\*\* "AI pick, not reviewed" is the PM's and the CTO's only\. A builder on Full that hits an open choice still doesn't park: it asks the PM \(the session that dispatched it: the loop coordinator, or the project's PM thread\) and waits for the answer, not for the owner\./);
  assert.match(full, /asks the CTO \(`routing`'s CTO role\) when the choice is outside its remit/);
  assert.match(full, /with the line that names the PM or CTO session that made it \(`docs\/decisions\.md` has the format\), before the builder goes on\./);
  assert.match(read(AUTOMATION), /"AI pick, not reviewed" names the PM and CTO only: a builder never picks\. It asks the PM and waits for the answer, not for the owner\./);
});

test("AC-1506-6: WHEN the skills are synced THEN the copies match and the full gate passes", () => {
  for (const path of [`${SCRIPTS}/decision-signoff.mjs`, FULL, AUTOMATION, ".agents/skills/idea/templates/decisions.md"]) {
    const copy = path.replace(/^\.agents\//, ".claude/");
    assert.ok(existsSync(join(REPO, copy)), `${copy} exists`);
    assert.equal(read(copy), read(path), `${copy} matches ${path}`);
  }
  const sync = spawnSync(process.execPath, [join(REPO, "scripts/sync-skills.mjs"), "--check"], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(sync.status, 0, `sync-skills.mjs --check failed: ${sync.stdout}${sync.stderr}`);
});

/** The repo from `repo(files)`, then `change(dir)` run on the branch and committed. */
function changed(files, change) {
  const dir = repo(files);
  change(dir);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "change");
  return dir;
}

test("AC-1506-2: WHEN an unsigned row hides as a header, under an added delimiter row, or with no leading pipe THEN the check fails and names it", () => {
  const unsigned = (id) => `| ${id} | 2026-12-03 | Builder picked X. | a; b | Why. | AI pick, not reviewed |`;
  const table = `${TABLE_HEAD}${OLD_ROW}${unsigned(2)}\n|---|---|---|---|---|---|\n${unsigned(3).slice(2)}\n\n${unsigned(4)}\n|---|---|---|---|---|---|\n`;
  const r = signoff(repo({ "docs/decisions.md": table }));
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /docs\/decisions\.md row 2: its last cell doesn't end with/, "a row followed by an added delimiter row");
  assert.match(r.stderr, /docs\/decisions\.md row "\|---\|---\|---\|---\|---\|---\|": its last cell doesn't end with/, "a delimiter row in the middle of a table");
  assert.match(r.stderr, /docs\/decisions\.md row 3: its last cell doesn't end with/, "a row with no leading pipe");
  assert.match(r.stderr, /docs\/decisions\.md row 4: it isn't under a table header/, "a two-line table with no # header");
});

test("AC-1506-2: WHEN docs or docs/decisions becomes a symlink to a folder of unsigned decisions THEN the check fails and names it", () => {
  const folder = signoff(changed({ "notes/9-1.md": decision("9-1", null) }, (dir) => {
    rmSync(join(dir, "docs/decisions"), { recursive: true });
    symlinkSync("../notes", join(dir, "docs/decisions"));
  }));
  assert.equal(folder.status, 1, folder.stdout);
  assert.match(folder.stderr, /docs\/decisions: a symlink where the decisions folder goes/);
  const docs = signoff(changed({ "d2/decisions/9-1.md": decision("9-1", null), "d2/decisions.md": `${TABLE_HEAD}| 2 | x | y | z | w | person |\n` }, (dir) => {
    rmSync(join(dir, "docs"), { recursive: true });
    symlinkSync("d2", join(dir, "Docs"));
  }));
  assert.equal(docs.status, 1, docs.stdout);
  assert.match(docs.stderr, /Docs: a symlink where the decisions folder goes/);
});

test("AC-1506-2: WHEN an existing decision file turns into a symlink THEN the check fails and names it", () => {
  const r = signoff(changed({}, (dir) => {
    rmSync(join(dir, "docs/decisions/7-1.md"));
    symlinkSync("../decisions.md", join(dir, "docs/decisions/7-1.md"));
  }));
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /docs\/decisions\/7-1\.md: a symlink/);
});

test("AC-1506-2: WHEN docs/decisions.md becomes a symlink THEN the check fails and names it", () => {
  const r = signoff(changed({ "notes.md": `${TABLE_HEAD}| 2 | x | y | z | w | person |\n` }, (dir) => {
    rmSync(join(dir, "docs/decisions.md"));
    symlinkSync("../notes.md", join(dir, "docs/decisions.md"));
  }));
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /docs\/decisions\.md: not a regular file \(mode 120000\)/);
});

test("AC-1506-2: WHEN a decision has no Originator line, or an uppercase BUILD session, or a row has no header THEN the check fails and names each", () => {
  const r = signoff(repo({
    "docs/decisions/9-1.md": decision("9-1", "- **Signed off:** PM session_01").replace(/^- \*\*Originator:\*\*.*\n/m, ""),
    "docs/decisions/9-2.md": decision("9-2", "- **Signed off:** CTO REBUILD-9"),
    "docs/decisions.md": `${TABLE_HEAD}${OLD_ROW}\n| 5 | 2026-12-03 | New. | a; b | Why. | person · Signed off: PM session_5 |\n`,
  }));
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /docs\/decisions\/9-1\.md: no `- \*\*Originator:\*\*` line before the sign-off/);
  assert.match(r.stderr, /docs\/decisions\/9-2\.md: the sign-off names a builder's session \(REBUILD-9\)/);
  assert.match(r.stderr, /docs\/decisions\.md row 5: it isn't under a table header/);
});

test("AC-1506-2: WHEN an unsigned row is added in a table with no outer pipes, or a table in a blockquote THEN the check fails and names it", () => {
  const bare = "Date | Decision | Originator\n--- | --- | ---\n2026-12-03 | Builder picked X. | AI pick, not reviewed\n";
  const quoted = "> | # | Date | Originator |\n> |---|---|---|\n> | 2 | x | AI pick, not reviewed |\n\n> > | # | Date | Originator |\n> > |---|---|---|\n> > | 3 | y | AI pick, not reviewed |\n";
  const r = signoff(repo({ "docs/decisions.md": `${TABLE_HEAD}${OLD_ROW}\n${bare}\n${quoted}` }));
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /docs\/decisions\.md row 2026-12-03: it isn't under a table header/, "a table with no outer pipes");
  assert.match(r.stderr, /docs\/decisions\.md row "> \| 2 \| x \| AI pick, not reviewed \|": it isn't under a table header/, "a table in a blockquote");
  assert.match(r.stderr, /docs\/decisions\.md row "> > \| 3 \| y \| AI pick, not reviewed \|": it isn't under a table header/, "a table in a nested blockquote");
});

test("AC-1506-2: WHEN an added prose line holds an unescaped pipe THEN the check fails, and a line with only escaped pipes doesn't count", () => {
  const r = signoff(repo({ "docs/decisions.md": `${TABLE_HEAD}${OLD_ROW}\nBuilder picked X | AI pick, not reviewed\n\nA \\| B \\| C stays prose.\n` }));
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /docs\/decisions\.md row Builder picked X: it isn't under a table header/);
  assert.doesNotMatch(r.stderr, /row A \\\| B/, "an escaped pipe isn't a row");
  const escaped = signoff(repo({ "docs/decisions.md": `${TABLE_HEAD}${OLD_ROW}\nA \\| B \\| C stays prose.\n` }));
  assert.equal(escaped.status, 0, escaped.stderr);
  assert.match(escaped.stdout, /0 added rows/);
});
