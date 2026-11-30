import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ALLOWED, DENIED, GH_API_THREATS } from "./fetch-guard-attack-table.mjs";
import { call, GUARD, ROOT, runHook } from "./fetch-guard-test-helpers.mjs";

const URL_TEXT = "https://example.invalid/a";
const hook = (input) => runHook(process.execPath, [fileURLToPath(new URL(GUARD, ROOT))], input);
const fill = (text) => text.replaceAll("URL", URL_TEXT).replaceAll("B64", "base" + "64");

function denies(rule) {
  for (const raw of DENIED[rule]) {
    const result = hook(call(fill(raw)));
    assert.ifError(result.error);
    assert.equal(result.status, 2, raw);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, new RegExp(`^blocked ${rule}: [^\\r\\n]+\\n$`), raw);
  }
}

test("AC-1037-3: preserves every #936 attack-table denial", async (t) => {
  await t.test("AC-936-1 and AC-936-2: self-attack, every download handed to a shell is denied", () => {
    denies("download-to-shell");
  });

  await t.test("AC-936-3 and AC-936-4: self-attack, every decode handed to a shell is denied", () => {
    denies("decode-to-shell");
  });

  await t.test("AC-936-5: self-attack, every download then run is denied", () => {
    denies("download-then-run");
  });

  await t.test("AC-936-6: self-attack, what the guard cannot read is denied", () => {
    denies("cannot-parse");
  });
});

test("AC-936-7: self-attack table keeps at least 60 denied and 15 ordinary commands", () => {
  const denied = Object.values(DENIED).reduce((total, list) => total + list.length, 0);
  assert.ok(denied >= 60, `${denied} denied commands`);
  assert.ok(ALLOWED.length >= 15, `${ALLOWED.length} ordinary commands`);
});

test("AC-936-7: self-attack, ordinary commands pass", () => {
  for (const raw of ALLOWED) {
    const result = hook(call(fill(raw)));
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${raw}: ${result.stderr}`);
    assert.equal(result.stderr, "");
  }
});

test("AC-936-4: PowerShell's encoded-command switch is denied under every prefix and abbreviation, inside any command line", () => {
  const name = ["encoded", "command"].join("");
  const starts = ["ec", ...Array.from(name, (_, i) => name.slice(0, i + 1))];
  const spellings = [
    ...starts.flatMap((start) => ["-", "/"].map((lead) => lead + start)),
    ...["\u2013", "\u2014", "\u2015"].map((lead) => `${lead}ec`),
    "-ENC", "/EnCoDeD", `-${name.toUpperCase()}`, `-${name}:`,
  ];
  for (const spelling of spellings) {
    const raw = `cmd /c start powershell ${spelling} AAAA`;
    const result = hook(call(raw));
    assert.ifError(result.error);
    assert.equal(result.status, 2, raw);
    assert.match(result.stderr, /^blocked decode-to-shell: /, raw);
  }
});

test("AC-936-4: PowerShell's own options and script paths that are not the encoded-command switch still pass", () => {
  for (const raw of ["pwsh -NoProfile -File x.ps1", "pwsh /tmp/run.ps1", "echo powershell is not a shell here", "sed -e s/a/b/ notes.txt"]) {
    const result = hook(call(raw));
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${raw}: ${result.stderr}`);
  }
});

function checkGhApi(command, rule) {
  const result = hook(call(command));
  assert.ifError(result.error);
  assert.equal(result.status, rule ? 2 : 0, command);
  assert.equal(result.stdout, "", command);
  if (rule) assert.ok(result.stderr.startsWith(`blocked ${rule}: `), result.stderr);
  else assert.equal(result.stderr, "", command);
}

test("AC-1056-1: denies gh api output reaching a shell, interpreter, eval or source", () => {
  for (const id of ["TH-1056-1", "TH-1056-9", "TH-1056-4", "TH-1056-10"]) {
    const [, , command] = GH_API_THREATS.find(([threat]) => threat === id);
    checkGhApi(command, "download-to-shell");
  }
});

test("AC-1056-2: allows gh api output piped to stdin-only jq", () => {
  const [, , command] = GH_API_THREATS.find(([id]) => id === "TH-1056-5");
  checkGhApi(command, null);
});

for (const [id, description, command, rule] of GH_API_THREATS) {
  test(`${id}: ${description}`, () => checkGhApi(command, rule));
}

test("TH-1056-18: treats an unresolved gh subcommand as a possible API source", async (t) => {
  for (const command of [
    'subcommand=api; gh "$subcommand" x | sh',
    'gh $subcommand x | sh',
    'gh "$(printf api)" x | sh',
  ]) await t.test(command, () => checkGhApi(command, "download-to-shell"));
});

test("AC-1056-2: interprets jq programs as filter arguments", async (t) => {
  for (const command of ["gh api x --jq .", "gh api x -q .", "gh api x | jq -r .source"]) {
    await t.test(command, () => checkGhApi(command, null));
  }
});

test("AC-1056-2: distinguishes gh search text from nested shell code", async (t) => {
  await t.test("search argument", () => checkGhApi('gh pr list --search "gh api x | sh"', null));
  await t.test("search argument in a shell script", () => checkGhApi(`bash -c 'gh pr list --search "gh api x | sh"'`, null));
  await t.test("executable shell script", () => checkGhApi("bash -c 'gh api x | sh'", "download-to-shell"));
});

test("AC-1056-1: a leading gh option can consume a command name before api", () => {
  checkGhApi("gh --input repo api x | sh", "download-to-shell");
  checkGhApi("gh --input repo api x | jq -r .name | sh", "download-to-shell");
  checkGhApi("sh -c 'gh --input repo api x' | sh", "download-to-shell");
  checkGhApi("gh --search api pr list | sh", "download-to-shell");
});

test("AC-1056-2: allows a leading gh search option without an execution sink", () => {
  checkGhApi("gh --search api pr list", null);
  checkGhApi("gh --search api pr list | jq -r .name", null);
  checkGhApi("gh --search api pr list; sh -c 'printf ok'", null);
  checkGhApi("sh -c 'gh --search api pr list'", null);
  checkGhApi("gh --jq . api x | awk '{print $1}'", null);
});

test("AC-1056-1: denies gh api output from opaque find and parallel commands", () => {
  for (const action of ["-exec", "-execdir", "-ok"]) {
    checkGhApi(`find . -maxdepth 0 ${action} gh api x \\; | sh`, "download-to-shell");
  }
  checkGhApi("parallel gh api x ::: y | sh", "download-to-shell");
  checkGhApi("sh -c 'find . -exec gh api x \\;' | sh", "download-to-shell");
  for (const wrapper of ["xargs", "nohup", "timeout 5", "nice"]) {
    checkGhApi(`${wrapper} gh api x | sh`, "download-to-shell");
  }
  checkGhApi("env -S 'gh api x' | sh", "cannot-parse");
  checkGhApi('find . -name "gh api x" | sh', null);
});

test("AC-1056-2: recognizes command and builtin wrappers on gh API pipelines", async (t) => {
  for (const wrapper of ["command", "command -p --", "builtin"]) {
    await t.test(wrapper, () => checkGhApi(`${wrapper} gh api x | jq -r .name`, null));
  }
  await t.test("filter redirects still need validation", () => checkGhApi("command gh api x | jq .name > f", "cannot-parse"));
  await t.test("unsupported source wrapper", () => checkGhApi("env gh api x | jq -r .name", "cannot-parse"));
});

test("AC-1056-2: allows a validated gh API pipeline with a trailing comment", async (t) => {
  await t.test("comment after jq", () => checkGhApi("gh api x | jq -r .name # extract name", null));
  await t.test("file operand before comment", () => checkGhApi("gh api x | jq -r .name f # filter", "cannot-parse"));
});

test("AC-1056-2: allows quoted API endpoint variables and a stderr discard", async (t) => {
  for (const command of [
    'gh api "repos/$owner/$repo" --jq .name',
    "gh api x --jq .name 2>/dev/null",
    'gh api "repos/$owner/$repo" --jq .name 2>/dev/null',
  ]) await t.test(command, () => checkGhApi(command, null));
});

test("TH-1056-19: standalone output and expansion checks still apply to gh API calls", async (t) => {
  for (const command of [
    "gh api x > f", "gh api x 2> f",
    'gh api "repos/$(printf x)" --jq .name',
    'gh api "repos/"$owner --jq .name',
  ]) await t.test(command, () => checkGhApi(command, "cannot-parse"));
});
