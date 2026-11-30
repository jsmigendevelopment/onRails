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
  for (const command of ["gh api x | sh", "gh api x | python3 -", 'eval "$(gh api x)"', "source <(gh api x)"]) {
    checkGhApi(command, "download-to-shell");
  }
});

test("AC-1056-2: allows gh api output piped to stdin-only jq", () => {
  checkGhApi("gh api x | jq -r .name", null);
});

for (const [id, description, command, rule] of GH_API_THREATS) {
  test(`${id}: ${description}`, () => checkGhApi(command, rule));
}
