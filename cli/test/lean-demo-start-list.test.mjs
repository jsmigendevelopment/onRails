// #3310 slice 4: the m1-start-list example runs the real listing-cost.mjs on two synthetic skills that differ only in
// one description character, e versus é.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = "scripts/lean/listing-cost.mjs";
const DIR = "scripts/lean/examples/m1-start-list";
const skillFile = (name) => `${REPO}/${DIR}/.agents/skills/${name}/SKILL.md`;
// Run from the repo root, exactly as the README's copyable command does.
const run = (...args) => spawnSync(process.execPath, [SCRIPT, "--root", DIR, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });

test("AC-3310-4: the wider description costs exactly one more listing byte with equal-length skill names", () => {
  const out = run("--json");
  assert.equal(out.status, 0, out.stderr);
  const json = JSON.parse(out.stdout);
  // Independent expected result, worked out by hand: "- " (2) + name (5) + ": " (2) + "Use for the cafe menu." (22)
  // + LF (1) = 32 bytes for plain. acute is the same line with é, two UTF-8 bytes in place of one: 33.
  assert.equal(json.target, "codex");
  assert.deepEqual(json.rows, [
    { skill: "acute", bytes: 33, tokens: 9 },
    { skill: "plain", bytes: 32, tokens: 8 },
  ]);
  assert.deepEqual(json.totals, { skills: 2, bytes: 65, tokens: 17 });
  const [acute, plain] = json.rows;
  assert.equal(acute.skill.length, plain.skill.length);
  assert.equal(acute.bytes - plain.bytes, 1);
});

test("AC-3310-4: the README's command prints the worked result saved in the example folder", () => {
  const out = run();
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, readFileSync(`${REPO}/${DIR}/expected.txt`, "utf8"));
  assert.match(out.stdout, /^\| 1 \| acute \| 33 \| 9 \|$/m);
  assert.match(out.stdout, /^\| 2 \| plain \| 32 \| 8 \|$/m);
  const readme = readFileSync(`${REPO}/${DIR}/README.md`, "utf8");
  assert.ok(readme.includes(`node ${SCRIPT} --root ${DIR}`), "README holds the copyable command");
});

test("AC-3310-4: the two fixtures differ only in e versus é, one character and one UTF-8 byte", () => {
  const plain = readFileSync(skillFile("plain"), "utf8");
  const acute = readFileSync(skillFile("acute"), "utf8");
  assert.equal(acute.replace("name: acute", "name: plain").replace("café", "cafe"), plain);
  assert.equal(acute.length, plain.length);
  assert.equal(Buffer.byteLength(acute) - Buffer.byteLength(plain), 1);
  assert.ok(acute.includes("caf\u00e9") && !acute.includes("cafe\u0301"), "é is the single precomposed U+00E9");
});
