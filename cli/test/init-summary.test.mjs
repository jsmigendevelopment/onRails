import { test } from "node:test";
import assert from "node:assert/strict";
import { init } from "../src/init.mjs";
import { readdirSync } from "node:fs";
import { relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { logger, makeKit, put, tmp } from "./helpers.mjs";

const coreKitDir = fileURLToPath(new URL("../../plugin/cli/kit/", import.meta.url));

function run(files = {}, options = {}) {
  const dir = tmp();
  for (const [path, text] of Object.entries(files)) put(dir, path, text);
  const log = logger();
  assert.equal(init(dir, { home: tmp(), log, ...options }), 0);
  return { dir, text: log.text(), lines: log.text().split("\n") };
}

function countFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && relative(dir, e.parentPath).split(sep)[0] !== ".git").length;
}

for (const [file, name] of [["package.json", "JavaScript or TypeScript"], ["pyproject.toml", "Python"],
  ["go.mod", "Go"], ["Cargo.toml", "Rust"]]) {
  test(`AC-984-1: WHEN init runs in a repo with ${file} THEN its summary names ${name}`, () => {
    const { text } = run({ [file]: "x\n" }, { entry: "join" });
    assert.match(text, new RegExp(`^Stack: ${name} \\(${file.replace(".", "\\.")}\\)\\.$`, "m"));
  });
}

test("AC-984-1: WHEN init finds no stack marker THEN its summary says it found none", () => {
  const { text } = run({ "notes.txt": "hello\n" }, { entry: "join" });
  assert.match(text, /^Stack: none found \(looked for package\.json, pyproject\.toml, go\.mod, Cargo\.toml\)\.$/m);
});

test("AC-984-1: WHEN a repo has two stack markers THEN the summary names both", () => {
  const { text } = run({ "package.json": "{}\n", "pyproject.toml": "[project]\n" }, { entry: "join" });
  assert.match(text, /^Stack: JavaScript or TypeScript \(package\.json\), Python \(pyproject\.toml\)\.$/m);
});

test("AC-984-2: WHEN init finishes in an existing repo THEN its last lines list what is unset and say to run /join", () => {
  const { lines } = run({ "pyproject.toml": "[project]\n" }, { entry: "join" });
  const tail = lines.slice(lines.lastIndexOf("Still unset (init only installs the kit):"));
  assert.ok(tail.length > 1 && tail.length <= 10, "the unset list is in the last lines");
  const text = tail.join("\n");
  for (const item of [/grill/, /check contract/, /stack pack/, /risk dial/]) assert.match(text, item);
  assert.match(tail.at(-1), /type \/join \(Codex: \$join\)/);
});

test("AC-984-2: WHEN init finishes in an empty folder THEN its last line says to run /idea", () => {
  const { lines } = run({}, { entry: "idea" });
  assert.ok(lines.includes("Still unset (init only installs the kit):"));
  assert.match(lines.at(-1), /type \/idea \(Codex: \$idea\)/);
});

test("AC-984-3: WHEN no stack pack exists for Python THEN init says so instead of implying one was applied", () => {
  const { text } = run({ "pyproject.toml": "[project]\n" }, { entry: "join" });
  assert.match(text, /^ {2}No onRails stack pack exists for Python, so none was applied\.$/m);
  assert.doesNotMatch(text, /Stack packs that fit Python/);
});

test("AC-984-3: WHEN the kit has no packs at all THEN a package.json repo is told none exists", () => {
  const { text } = run({ "package.json": "{}\n" }, { entry: "join", kitDir: coreKitDir });
  assert.match(text, /No onRails stack pack exists for JavaScript or TypeScript, so none was applied\./);
});

test("AC-984-3: WHEN a pack fits the stack THEN init names it and says none was applied", () => {
  const kitDir = makeKit("9.9.9", { "AGENTS.md": "# rules\n" }, { "py-web": { files: { "pyproject.toml": "0" } }, other: { files: {} } });
  const { text } = run({ "pyproject.toml": "[project]\n" }, { entry: "join", kitDir });
  assert.match(text, /Stack packs that fit Python: py-web\. None was applied: \/join picks one\./);
  assert.doesNotMatch(text, /No onRails stack pack exists for Python/);
});

test("init's added count includes the install record and .onrails/.gitignore (owner comment on #984)", () => {
  const { dir, text } = run({}, { entry: "idea", kitDir: coreKitDir });
  const added = Number(text.match(/^(\d+) added\.$/m)?.[1]);
  assert.equal(added, countFiles(dir));
});
