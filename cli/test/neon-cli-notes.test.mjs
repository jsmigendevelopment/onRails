// #601: the Neon page's CLI section names the first CLI version with `--no-secrets` and the current sign-in
// command, and the idea skill's first-deploy key list names `DATABASE_URL`, not the Neon API key. These rules
// are text the agents read, so the tests read the text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const neon = () => read(".agents/skills/secrets/providers/neon.md");
const cliSection = () => {
  const text = neon();
  const start = text.indexOf("## 3. The Neon CLI");
  assert.ok(start >= 0, "section 3 not found");
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start, end === -1 ? undefined : end);
};
const keyList = () => {
  const line = read(".agents/skills/idea/SKILL.md")
    .split("\n")
    .find((l) => l.includes("List every account and key the first test deploy needs"));
  assert.ok(line, "the first-deploy key list not found");
  return line;
};

test("AC-601-1: neon.md section 3 names Neon CLI 4.9.0 as the first version with --no-secrets and says to check the version first", () => {
  const section = cliSection();
  assert.match(section, /`--no-secrets` needs Neon CLI 4\.9\.0 or newer/);
  assert.match(section, /older CLI ignores it and still prints the connection string/i);
  assert.match(section, /Run `neon --version` first/);
});

test("AC-601-2: neon.md signs in with `neon login` and no longer says `neon auth`", () => {
  assert.match(cliSection(), /^\s*neon login$/m);
  assert.doesNotMatch(neon(), /neon auth/);
});

test("AC-601-3: the idea skill's Go test deploy key list names DATABASE_URL and no Neon API key", () => {
  const list = keyList();
  assert.match(list, /for a Go service/);
  assert.match(list, /`DATABASE_URL`/);
  assert.doesNotMatch(list, /Neon API key/i);
});
