// #2306: the TOML reader refuses a key that reaches an object's prototype, in every place a key can stand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TomlError, parseToml } from "../../.agents/skills/writing-for-people/scripts/prose-toml.mjs";

// Each form puts the key on line 2, under a first line whose text must never show in the error.
const SECRET = "kept-out-of-errors";
// The key spelled with its first letter as a \u escape inside a basic string: the reader must refuse what it decodes.
const escaped = (k) => `"\\u${k.codePointAt(0).toString(16).padStart(4, "0")}${k.slice(1)}"`;
const forms = (k) => ({
  "a table header": `title = "${SECRET}"\n[a.${k}]\npolluted = "yes"\n`,
  "a top-level table header": `title = "${SECRET}"\n[${k}]\npolluted = "yes"\n`,
  "an array-of-tables header": `title = "${SECRET}"\n[[a.${k}]]\npolluted = "yes"\n`,
  "a quoted table header": `title = "${SECRET}"\n[a."${k}"]\npolluted = "yes"\n`,
  "a literal-quoted table header": `title = "${SECRET}"\n[a.'${k}']\npolluted = "yes"\n`,
  "an escaped table header": `title = "${SECRET}"\n[a.${escaped(k)}]\npolluted = "yes"\n`,
  "a dotted key": `title = "${SECRET}"\na.${k}.polluted = "yes"\n`,
  "a dotted key's last part": `title = "${SECRET}"\na.${k} = { polluted = "yes" }\n`,
  "a quoted dotted key": `title = "${SECRET}"\na."${k}".polluted = "yes"\n`,
  "a literal-quoted dotted key": `title = "${SECRET}"\na.'${k}'.polluted = "yes"\n`,
  "an escaped dotted key": `title = "${SECRET}"\na.${escaped(k)}.polluted = "yes"\n`,
  "an inline table": `title = "${SECRET}"\na = { ${k} = { polluted = "yes" } }\n`,
  "an inline table's dotted key": `title = "${SECRET}"\na = { ${k}.polluted = "yes" }\n`,
  "an inline table's quoted key": `title = "${SECRET}"\na = { '${k}' = { polluted = "yes" } }\n`,
  "an inline table's escaped key": `title = "${SECRET}"\na = { ${escaped(k)} = { polluted = "yes" } }\n`,
});

const refuses = (text) => {
  assert.throws(
    () => parseToml(text),
    (e) => e instanceof TomlError && e.message.startsWith("line 2: ") && !e.message.includes(SECRET),
  );
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
};

for (const [place, text] of Object.entries(forms("__proto__"))) {
  test(`AC-2306-1: WHEN a TOML text has a __proto__ key in ${place} THEN parseToml throws a TomlError naming the line and Object.prototype is unchanged`, () => {
    refuses(text);
  });
}

for (const k of ["constructor", "prototype"]) {
  for (const [place, text] of Object.entries(forms(k))) {
    test(`AC-2306-2: WHEN a TOML text has a ${k} key in ${place} THEN parseToml throws a TomlError naming the line`, () => {
      refuses(text);
    });
  }
}

test("AC-2330-1: WHEN policy input uses a reserved key THEN the error explains the Object.prototype risk without changing it", () => {
  const before = Object.getOwnPropertyDescriptors(Object.prototype);
  for (const key of ["__proto__", "constructor", "prototype"]) {
    assert.throws(() => parseToml(forms(key)["an escaped table header"]), /is not allowed as a key.*Object\.prototype/);
  }
  assert.deepEqual(Object.getOwnPropertyDescriptors(Object.prototype), before);
});
