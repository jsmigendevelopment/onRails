import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ALLOWED, DENIED } from "./fetch-guard-attack-table.mjs";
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

test("AC-936-1 and AC-936-2: self-attack, every download handed to a shell is denied", () => {
  denies("download-to-shell");
});

test("AC-936-3 and AC-936-4: self-attack, every decode handed to a shell is denied", () => {
  denies("decode-to-shell");
});

test("AC-936-5: self-attack, every download then run is denied", () => {
  denies("download-then-run");
});

test("AC-936-6: self-attack, what the guard cannot read is denied", () => {
  denies("cannot-parse");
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
