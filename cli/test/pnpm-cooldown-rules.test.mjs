import assert from "node:assert/strict";
import { test } from "node:test";
import { unixOnly } from "./helpers.mjs";
import { HEAD, patchedFile, rules } from "./pr-rules-fakes.mjs";

const BASE = "a".repeat(40);
const MERGE_BASE = "b".repeat(40);
const REPO = "repos/acme/app";
const WORKSPACE = "apps/web/pnpm-workspace.yaml";
const POLICY = ["minimumReleaseAge: 10080", "trustPolicy: no-downgrade"];
const EXCLUDE = "minimumReleaseAgeExclude:";
const ISSUE = "https://github.com/acme/app/issues/37";
const ENTRY = "  - '@scope/pkg@1.2.3'";

// The Git trees GitHub gives for a commit: one folder per path segment, and `mode` on the file (120000 is a symlink).
function trees(commit, path, mode, tag) {
  const names = path.split("/");
  const ids = [commit, ...names.slice(0, -1).map((_, index) => `${tag}${index}`.padEnd(40, tag))];
  const type = mode === "160000" ? "commit" : "blob";
  return Object.fromEntries(names.map((name, index) => {
    const last = index === names.length - 1;
    const entry = { path: name, mode: last ? mode : "040000", type: last ? type : "tree", sha: ids[index + 1] ?? "e".repeat(40) };
    return [`${REPO}/git/trees/${ids[index]}`, { truncated: false, tree: [entry, { path: "other", mode: "100644", type: "blob", sha: "f".repeat(40) }] }];
  }));
}

function workspaceChange(before, after, { previous = "", status = "modified", patch, beforeMode = "100644", afterMode = "100644" } = {}) {
  const oldLines = before ?? [];
  const newLines = after ?? [];
  const file = patchedFile(WORKSPACE, patch ?? [...oldLines.map((line) => `-${line}`), ...newLines.map((line) => `+${line}`)], { previous, status });
  const contents = (lines) => {
    const data = Buffer.from(lines.join("\n") + "\n");
    return { type: "file", size: data.length, encoding: "base64", content: data.toString("base64") };
  };
  return rules({
    files: [file],
    api: {
      [`${REPO}/pulls/9`]: {
        user: { login: "builder" }, body: "Closes #5",
        head: { ref: "fix/5-review", sha: HEAD }, base: { sha: BASE },
        changed_files: 1, additions: file[1], deletions: file[2],
      },
      [`${REPO}/compare/${BASE}...${HEAD}`]: { merge_base_commit: { sha: MERGE_BASE } },
      ...(before && { [`${REPO}/contents/${previous || WORKSPACE}?ref=${MERGE_BASE}`]: contents(before) }),
      ...(before && trees(MERGE_BASE, previous || WORKSPACE, beforeMode, "1")),
      ...(after && { [`${REPO}/contents/${WORKSPACE}?ref=${HEAD}`]: contents(after) }),
      ...(after && trees(HEAD, WORKSPACE, afterMode, "2")),
    },
  });
}

function assertRisky(result, reason) {
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^Lane: risky\b.*pnpm-workspace\.yaml/m);
  assert.match(result.stdout, reason);
}

test("AC-938-3: a linked new exact pnpm exception enters the risky lane", unixOnly, () => {
  assertRisky(workspaceChange(POLICY, [...POLICY, EXCLUDE, `${ENTRY} # ${ISSUE}`]), /@scope\/pkg@1\.2\.3/);
  const before = [...POLICY, EXCLUDE, "  - old-pkg@1.2.3", "  # Fixes #37"];
  assertRisky(workspaceChange(before, [...before, ENTRY], { patch: [`+${ENTRY}`] }), /@scope\/pkg@1\.2\.3/);
  assertRisky(workspaceChange(POLICY, [...POLICY, `${EXCLUDE} # ${ISSUE}`, ENTRY]), /@scope\/pkg@1\.2\.3/);
  assertRisky(workspaceChange(null, [...POLICY, `"${EXCLUDE.slice(0, -1)}": ["pkg@1.2.3"] # ${ISSUE}`],
    { status: "added" }), /pkg@1\.2\.3/);
});

test("AC-938-4: a lower age or removed trust policy enters the risky lane", unixOnly, () => {
  assertRisky(workspaceChange(POLICY, ["minimumReleaseAge: 1440", POLICY[1]]), /minimumReleaseAge/);
  assertRisky(workspaceChange([POLICY[1]], ["minimumReleaseAge: 0", POLICY[1]]), /minimumReleaseAge/);
  assertRisky(workspaceChange(POLICY, [POLICY[0]]), /trustPolicy/);
  assertRisky(workspaceChange(POLICY, ["minimumReleaseAge: 10080", "trustPolicy: off"]), /trustPolicy/);
  assertRisky(workspaceChange(POLICY, null, { status: "removed" }), /minimumReleaseAge/);
});

test("AC-938-5: an unlinked new pnpm exception fails and names the entry", unixOnly, () => {
  for (const after of [
    [...POLICY, EXCLUDE, ENTRY],
    [...POLICY, EXCLUDE, `  # ${ISSUE}`, "", ENTRY],
    [...POLICY, EXCLUDE, "  - '@scope/pkg@1.2.3#37'"],
  ]) {
    const result = workspaceChange(POLICY, after);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /@scope\/pkg@1\.2\.3.*issue link/);
  }
  const range = workspaceChange(POLICY, [...POLICY, EXCLUDE, `  - 'pkg@^1.2.3' # ${ISSUE}`]);
  assert.equal(range.status, 1, range.stdout);
  assert.match(range.stderr, /pkg@\^1\.2\.3.*exact version/);
});

test("AC-938-6: a changed workspace with invalid YAML enters the risky lane", unixOnly, () => {
  for (const invalid of ["packages: [unterminated", "catalog:\n  broken: : value", "minimumReleaseAge: 20000"]) {
    assertRisky(workspaceChange(POLICY, [...POLICY, invalid]), /cannot parse/);
  }
});

test("existing exceptions and stronger pnpm settings keep the standard lane", unixOnly, () => {
  const unrelated = ["packages:", "- apps/*", "allowBuilds:", "  esbuild: true"];
  const before = [...unrelated, ...POLICY, EXCLUDE, ENTRY, "  - another-pkg@1.2.3"];
  const after = [...unrelated, "minimumReleaseAge: 12000", POLICY[1], EXCLUDE, "  - another-pkg@1.2.3", ENTRY];
  const result = workspaceChange(before, after);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /Lane: risky/);
});

const changeFile = (name, lines, options) => rules({ files: [patchedFile(name, lines, options)] });
const risky = (result, file, reason) => {
  assert.equal(result.status, 0, result.stderr);
  const line = result.stdout.split("\n").find((text) => text.startsWith("Lane: risky"));
  assert.ok(line?.includes(file) && line.includes(reason), `${file} ${reason}: ${result.stdout}`);
};

test("attack: the cooldown set outside a workspace file or in another spelling enters the risky lane", unixOnly, () => {
  const lines = [
    ["package.json", '+  "pnpm": { "minimum\\u0052eleaseAge": 0 }'],
    [".npmrc", "+minimum-release-age=0"],
    [".npmrc", "-trust-policy=no-downgrade"],
    ["scripts/setup.sh", "+PNPM_CONFIG_MINIMUM_RELEASE_AGE=0 pnpm install"],
    ["package.json", '+  "install:fast": "pnpm install --config.minimumReleaseAge=0"'],
    ["package.json", '+  "pnpm": { "minimum\u0052eleaseAge": 0 }'],
    ["lefthook.yml", "+    run: npm_config_trust_policy=off pnpm i"],
  ];
  for (const [file, line] of lines) risky(changeFile(file, [line]), file, "pnpm cooldown or trust setting");
  const prose = changeFile("docs/notes.md", ["+Set minimumReleaseAge to 10080."]);
  assert.doesNotMatch(prose.stdout, /Lane: risky/);
});

test("attack: a changed Dependabot config enters the risky lane", unixOnly, () => {
  const edits = [
    [["-      default-days: 7", "+      default-days: 1"], {}],
    [["-    cooldown:", "-      default-days: 7"], {}],
    [["+  - package-ecosystem: npm", "+    directory: /"], {}],
    [["+      exclude:", "+        - '*'"], {}],
    [["+      7"], {}],
    [["+version: 2"], { status: "added" }],
  ];
  for (const [patch, options] of edits) risky(changeFile("stacks/tanstack-start/.github/dependabot.yml", patch, options), "dependabot.yml", "Dependabot config");
  risky(changeFile(".github/dependabot.yaml", ["+version: 2"], { previous: ".github/old.yml", status: "renamed" }), "dependabot.yaml", "Dependabot config");
  assert.doesNotMatch(changeFile("stacks/tanstack-start/.github/other.yml", ["+version: 2"]).stdout, /Lane: risky/);
});

test("attack: a new workspace file, a sibling policy key or a quoted key enters the risky lane", unixOnly, () => {
  risky(workspaceChange(null, ["packages:", "  - apps/*"], { status: "added" }), "pnpm-workspace.yaml", "lowers or removes minimumReleaseAge");
  risky(workspaceChange(null, ["minimumReleaseAge: 1440", POLICY[1]], { status: "added" }), "pnpm-workspace.yaml", "lowers or removes minimumReleaseAge");
  risky(workspaceChange(null, ["minimumReleaseAge: 10080"], { status: "added" }), "pnpm-workspace.yaml", "trustPolicy");
  for (const extra of [["minimumReleaseAgeStrict: false"], ["trustPolicyIgnoreAfter: 20000"], ["MinimumReleaseAge: 0"],
    ["minimum-release-age: 0"], ["trustPolicyExclude:", "  - pkg@1.2.3"], ['"trust-policy": off']]) {
    risky(workspaceChange(POLICY, [...POLICY, ...extra]), "pnpm-workspace.yaml", "changes");
  }
  risky(workspaceChange(POLICY, [`"minimumReleaseAge": 0`, POLICY[1]]), "pnpm-workspace.yaml", "minimumReleaseAge");
  risky(workspaceChange(POLICY, [`minimumReleaseAge: "0"`, POLICY[1]]), "pnpm-workspace.yaml", "minimumReleaseAge");
  risky(workspaceChange(POLICY, ["minimumReleaseAge: 10080", "trustPolicy: off # no-downgrade"]), "pnpm-workspace.yaml", "trustPolicy");
  risky(workspaceChange(POLICY, ["{minimumReleaseAge: 0}"]), "pnpm-workspace.yaml", "cannot parse");
  risky(workspaceChange(POLICY, [...POLICY, "x: &a 1", "y: *a"]), "pnpm-workspace.yaml", "cannot parse");
  risky(workspaceChange(POLICY, [...POLICY, "<<: {minimumReleaseAge: 0}"]), "pnpm-workspace.yaml", "cannot parse");
  risky(workspaceChange(POLICY, [...POLICY, "\tminimumReleaseAge: 0"]), "pnpm-workspace.yaml", "cannot parse");
  risky(workspaceChange(POLICY, [...POLICY, "---", "minimumReleaseAge: 0"]), "pnpm-workspace.yaml", "cannot parse");
  risky(workspaceChange(POLICY, [POLICY[0], "trustPolicy: |", "  off"]), "pnpm-workspace.yaml", "cannot parse");
});

test("attack: a wildcard, a range or a version list as a pnpm exception fails", unixOnly, () => {
  for (const entry of ["'*'", "'@scope/*'", "pkg", "'pkg@1.2.3 || 1.2.4'", "'pkg@>=1.0.0'", "'pkg@latest'", "pkg@1.2.3-"]) {
    const result = workspaceChange(POLICY, [...POLICY, EXCLUDE, `  - ${entry} # ${ISSUE}`]);
    assert.equal(result.status, 1, `${entry}: ${result.stdout}`);
    assert.match(result.stderr, /exact version/);
  }
  const flow = workspaceChange(POLICY, [...POLICY, `${EXCLUDE} ['pkg@1.2.3'] # ${ISSUE}`]);
  assert.equal(flow.status, 0, flow.stderr);
  assert.match(flow.stdout, /Lane: risky/);
});

const NBSP = "\u00a0";

test("attack: a key with a character YAML keeps in it is another key, so the setting is missing", unixOnly, () => {
  const policy = (...lines) => workspaceChange(POLICY, lines);
  risky(policy(`${NBSP}minimumReleaseAge: 10080`, POLICY[1]), "pnpm-workspace.yaml", "lowers or removes minimumReleaseAge");
  risky(policy(`${NBSP}minimumReleaseAge: 10080`, POLICY[1]), "pnpm-workspace.yaml", "cannot parse");
  risky(policy(POLICY[0], `${NBSP}trustPolicy: no-downgrade`), "pnpm-workspace.yaml", "trustPolicy");
  risky(policy(`\u200bminimumReleaseAge: 10080`, POLICY[1]), "pnpm-workspace.yaml", "minimumReleaseAge");
  risky(policy(`minimumReleaseAge:${NBSP}10080`, POLICY[1]), "pnpm-workspace.yaml", "cannot parse");
  risky(policy(`minimumReleaseAge: 10080${NBSP}`, POLICY[1]), "pnpm-workspace.yaml", "cannot parse");
  risky(workspaceChange(POLICY, [...POLICY, EXCLUDE, `  -${NBSP}pkg@1.2.3 # ${ISSUE}`]), "pnpm-workspace.yaml", "cannot parse");
});

test("attack: an entry listed twice is checked once for each time it is listed", unixOnly, () => {
  const linked = [...POLICY, EXCLUDE, `${ENTRY} # ${ISSUE}`];
  for (const added of [["", ENTRY], [ENTRY], ["", "  - '@scope/pkg@1.2.3' # not a link"], [`  # ${ISSUE}`, "", ENTRY]]) {
    const result = workspaceChange(linked, [...linked, ...added]);
    assert.equal(result.status, 1, `${added}: ${result.stdout}`);
    assert.match(result.stderr, /@scope\/pkg@1\.2\.3.*issue link/);
  }
  const unlinkedFirst = workspaceChange(linked, [...POLICY, EXCLUDE, ENTRY, "", `${ENTRY} # ${ISSUE}`]);
  assert.equal(unlinkedFirst.status, 1, unlinkedFirst.stdout);
  const twice = workspaceChange(linked, [...linked, "", `${ENTRY} # ${ISSUE}`]);
  assert.equal(twice.status, 0, twice.stderr);
  assert.match(twice.stdout, /^Lane: risky\b.*@scope\/pkg@1\.2\.3/m);
  const dropped = workspaceChange([...linked, "", `${ENTRY} # ${ISSUE}`], linked);
  assert.equal(dropped.status, 0, dropped.stderr);
  assert.doesNotMatch(dropped.stdout, /Lane: risky/);
  const flow = workspaceChange(linked, [...POLICY, `${EXCLUDE} ['@scope/pkg@1.2.3', '@scope/pkg@1.2.3'] # ${ISSUE}`]);
  assert.equal(flow.status, 0, flow.stderr);
  assert.match(flow.stdout, /^Lane: risky\b.*@scope\/pkg@1\.2\.3/m);
});

test("AC-938-5: linking an existing exception does not cover a new unlinked duplicate", unixOnly, () => {
  const entry = "  - pkg@1.2.3";
  const other = "  - another-pkg@1.2.3";
  const before = [...POLICY, EXCLUDE, entry, other];
  const after = [...POLICY, EXCLUDE, "  # Fixes #37", entry, other, entry];
  const patch = [...POLICY, EXCLUDE].map((line) => ` ${line}`);
  patch.push("+  # Fixes #37", ` ${entry}`, ` ${other}`, `+${entry}`);
  const result = workspaceChange(before, after, { patch });
  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.match(result.stderr, /pnpm-workspace\.yaml: minimumReleaseAgeExclude entry "pkg@1\.2\.3" needs an issue link/);
});

test("AC-938-5: removing packages: exposes an unlinked exception on a context line", unixOnly, () => {
  const entry = "  - pkg@1.2.3";
  const linked = `${entry} # ${ISSUE}`;
  const quoted = `  - 'pkg@1.2.3' # ${ISSUE}`;
  const before = [...POLICY, EXCLUDE, linked, "packages:", entry];
  const after = [...POLICY, EXCLUDE, quoted, entry];
  const patch = [...POLICY, EXCLUDE].map((line) => ` ${line}`);
  patch.push(`-${linked}`, "-packages:", `+${quoted}`, ` ${entry}`);
  const result = workspaceChange(before, after, { patch });
  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.match(result.stderr, /pnpm-workspace\.yaml: minimumReleaseAgeExclude entry "pkg@1\.2\.3" needs an issue link/);
});

test("attack: a pnpm-workspace.yaml symlink or submodule is risky and never followed", unixOnly, () => {
  const neverFollowed = (result, ref) => {
    risky(result, WORKSPACE, "symlink");
    assert.ok(!result.calls.includes(`${REPO}/contents/${WORKSPACE}?ref=${ref}`), result.calls);
  };
  const symlink = { afterMode: "120000" };
  neverFollowed(workspaceChange(POLICY, POLICY, symlink), HEAD);
  neverFollowed(workspaceChange(POLICY, ["minimumReleaseAge: 1", POLICY[1]], symlink), HEAD);
  neverFollowed(workspaceChange(null, POLICY, { status: "added", afterMode: "120000" }), HEAD);
  neverFollowed(workspaceChange(POLICY, POLICY, { beforeMode: "120000" }), MERGE_BASE);
  neverFollowed(workspaceChange(POLICY, POLICY, { afterMode: "160000" }), HEAD);
  assert.doesNotMatch(workspaceChange(POLICY, [...POLICY, "packages:", "  - apps/*"], { afterMode: "100755" }).stdout, /Lane: risky/);
});
