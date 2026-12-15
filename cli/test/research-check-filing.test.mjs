// #2271: check-filing.mjs refuses an issue for a public repo when its title or body names a term from the personal
// profile's [research] restricted list. Every term here is a made-up placeholder.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { fake, put, safeEnv, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPT = join(ROOT, ".agents/skills/research/scripts/check-filing.mjs");
const unix = { skip: process.platform === "win32" ? "the fake gh is a shell script" : false };
const TERMS = '[research]\nlibrary = "person/library"\nrestricted = ["Zorblat Quill", "vexmoor"]\n';
const CLEAN = "Add a sort order to the list\nThe list sorts by date.\n";

// The fake gh answers `gh api repos/<owner>/<name> --jq .private` by the repo's name.
const GH = `#!/bin/sh
case "$2" in
  repos/person/private) echo true ;;
  repos/person/public) echo false ;;
  repos/person/null) echo null ;;
  repos/person/empty) ;;
  repos/person/forbidden) echo "gh: Resource not accessible by integration (HTTP 403)" >&2; exit 1 ;;
  *) echo "gh: Not Found (HTTP 404)" >&2; exit 1 ;;
esac
`;

// Runs the check for repo with the body text. personal is the personal profile's text (null: none), project the
// project's docs/profile.toml (null: none). A given home is used as it is.
function check(body, { repo = "person/public", personal = TERMS, project = null, home = tmp("onrails-filing-home-") } = {}) {
  const dir = tmp("onrails-filing-project-");
  const bin = tmp("onrails-filing-bin-");
  fake(bin, "gh", GH);
  if (personal !== null) put(home, ".onrails/profile.toml", personal);
  if (project !== null) put(dir, "docs/profile.toml", project);
  put(dir, "issue.md", body);
  const env = safeEnv({ HOME: home, USERPROFILE: home }, { bins: [bin], cwd: dir });
  const r = spawnSync(process.execPath, [SCRIPT, "--repo", repo, join(dir, "issue.md")], { env, cwd: dir, encoding: "utf8", timeout: 10000 });
  if (r.error) throw r.error;
  return { ...r, out: r.stdout + r.stderr };
}

const refused = (r, number) => {
  assert.equal(r.status, 1, r.out);
  assert.match(r.stderr, /^refused: /m);
  if (number) assert.match(r.stderr, new RegExp(`restricted term ${number}\\b`));
  // The refusal can go into an FYI: it never quotes a term.
  assert.doesNotMatch(r.out, /zorblat|quill|vexmoor/i);
};
const passed = (r) => assert.equal(r.status, 0, r.out);

test("AC-2271-1: WHEN the target repo is public and the title or body names a restricted term THEN check-filing.mjs exits 1 and names the term's number, not its text", unix, () => {
  refused(check("Add a sort order\nThe vexmoor list sorts by date.\n"), 2);
  refused(check("Zorblat Quill: add a sort order\nThe list sorts by date.\n"), 1);
});

test("AC-2271-2: WHEN the term is hidden by case, full-width letters, an invisible character, Markdown emphasis, or a hyphen in place of a space THEN it still exits 1", unix, () => {
  for (const hidden of [
    "ZORBLAT quill",
    "Zorb​lat Quill",
    "Zorblat­Quill".replace("­", " ­"),
    "Zor‮blat Quill",
    "Ｚｏｒｂｌａｔ Ｑｕｉｌｌ",
    "**Zorblat** Quill",
    "Zor**blat Qu**ill",
    "Zor__blat__ Quill",
    "~~Zorblat~~ `Quill`",
    "Zorblat-Quill",
    "zorblat_quill",
    "Zorblat.Quill",
    "Zorblat\n  Quill",
    "Zorblat—Quill",
    "see https://example.com/docs/zorblat-quill/readme",
    "see [the notes](https://example.com/zorblat%20quill)",
    "&#90;orblat Quill",
    "Zor<b>blat</b> Quill",
    "<https://example.com/zorblat-quill>",
    "Zorblat\\-Quill",
    "Zorblat Quills are listed",
  ]) refused(check(`Add a sort order\nThe list names ${hidden} today.\n`), 1);
  refused(check("Add a sort order\nThe list names VEX‍moor today.\n"), 2);
});

test("AC-2271-2: WHEN a named HTML reference splits the term or spells its letters THEN it exits 1", unix, () => {
  for (const hidden of ["Zor&shy;blat Quill", "Zor&ZeroWidthSpace;blat Quill", "Zorblat&nbsp;Quill", "&Zopf;orblat Quill", "Zorblat Quill &copy;"]) {
    const r = check(`Add a sort order\nThe list names ${hidden} today.\n`);
    refused(r);
    assert.match(r.stderr, /HTML named character reference other than &amp; &lt; &gt; &quot; &apos;/);
  }
  // The five basic ones are decoded and checked like any other text.
  refused(check("Add a sort order\nThe list names Zorblat&lt;b&gt;&lt;/b&gt; Quill today.\n"), 1);
  passed(check("Add a sort order\nTom &amp; Jerry &lt;3 &quot;lists&quot; &apos;today&apos;.\n"));
  passed(check("Zor&shy;blat Quill\n", { repo: "person/private" }));
});

test("AC-2271-3: WHEN the repo's visibility read returns anything but true for private, or fails THEN the repo counts as public", unix, () => {
  for (const repo of ["person/public", "person/null", "person/empty", "person/forbidden", "person/missing", "not a repo"]) {
    refused(check("Add a sort order\nThe vexmoor list.\n", { repo }), 2);
    refused(check(CLEAN, { repo, personal: null }));
    passed(check(CLEAN, { repo }));
  }
});

test("AC-2271-4: WHEN there's no personal profile, or its restricted value isn't a list of strings, or any other unreadable list THEN every body for a public repo exits 1", unix, () => {
  for (const personal of [
    null,
    '[research]\nrestricted = "Zorblat Quill"\n',
    "[research]\nrestricted = [1, 2]\n",
    '[research]\nrestricted = ["vexmoor", 3]\n',
    '[research]\nrestricted = { term = "vexmoor" }\n',
    '[research]\nrestricted = [["vexmoor"]]\n',
    '[research]\nrestricted = [""]\n',
    '[research]\nrestricted = ["vexmoor", " -_. "]\n',
    '[research]\nrestricted = ["vexmoor"]\nrestricted = ["vexmoor"]\n',
    '[research]\nrestricted = ["vexmoor"\n',
    'research = "vexmoor"\n',
    '[[research]]\nrestricted = ["vexmoor"]\n',
    Buffer.concat([Buffer.from('[research]\nrestricted = ["vex'), Buffer.from([0xff]), Buffer.from('moor"]\n')]),
  ]) refused(check(CLEAN, { personal }));
  // A profile that is a folder can't be read either.
  const home = tmp("onrails-filing-home-");
  mkdirSync(join(home, ".onrails", "profile.toml"), { recursive: true });
  refused(check(CLEAN, { personal: null, home }));
});

test("AC-2271-5: WHEN the repo is private THEN it exits 0, terms or not", unix, () => {
  passed(check("Zorblat Quill\nThe vexmoor list.\n", { repo: "person/private" }));
  passed(check(CLEAN, { repo: "person/private" }));
  passed(check("Zorblat Quill\n", { repo: "person/private", personal: null }));
  passed(check("Zorblat Quill\n", { repo: "person/private", personal: '[research]\nrestricted = "x"\n' }));
});

test("AC-2271-6: WHEN the repo is public and no term matches THEN it exits 0", unix, () => {
  passed(check(CLEAN));
  passed(check("Zorblat notes\nQuill pens and moor walks.\n"));
  passed(check("Zorblat Quill\n", { personal: '[research]\nlibrary = "person/library"\n' }));
  passed(check("Zorblat Quill\n", { personal: "[research]\nrestricted = []\n" }));
  passed(check("Zorblat Quill\n", { personal: '[writing]\ndefault_voice = "mine"\n' }));
});

test("AC-2271-7: WHEN docs/profile.toml holds a restricted list THEN it is ignored and a warning says to move it to ~/.onrails/profile.toml", unix, () => {
  const none = '[research]\nlibrary = "person/library"\n';
  for (const project of ['[research]\nrestricted = ["Plinkett"]\n', 'research.restricted = ["Plinkett"]\n', '[research]\n"restricted" = [\n  "Plinkett",\n]\n']) {
    const r = check("Plinkett notes\nThe list.\n", { personal: none, project });
    passed(r);
    assert.match(r.stderr, /^warn: .*docs[/\\]profile\.toml sets \[research\] restricted\. Ignored: move it to .*\.onrails[/\\]profile\.toml/m);
    assert.doesNotMatch(r.out, /plinkett/i);
  }
  // The personal list still decides.
  refused(check("Plinkett and vexmoor\n", { project: '[research]\nrestricted = ["Plinkett"]\n' }), 2);
  assert.doesNotMatch(check(CLEAN, { project: '[research]\nlocation = "repo"\n' }).stderr, /warn:/);
});

test("WHEN the repo or the body file is missing THEN it exits 2 with the usage, and a missing file refuses", unix, () => {
  const home = tmp("onrails-filing-home-");
  const env = safeEnv({ HOME: home, USERPROFILE: home }, { cwd: home });
  for (const args of [[], ["--repo", "person/private"], [join(home, "issue.md")], ["--repo", "person/public", join(home, "missing.md")]]) {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { env, cwd: home, encoding: "utf8", timeout: 10000 });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /Usage: node check-filing\.mjs --repo <owner\/name> <body-file>|can't read/);
  }
});
