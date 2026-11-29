// #601: the Neon page's CLI section names the first CLI version with `--no-secrets` and the current sign-in
// command, and the idea skill's first-deploy key list names `DATABASE_URL`, not the Neon API key. These rules
// are text the agents read, so the tests read the text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { steps, unbranched } from "./full-branch-scan.mjs";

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

// Round 1 review of #790: the stop for an old CLI must also cover a missing or unreadable CLI and hidden output,
// and the step that stops needs its own On Full branch (#254).
const stopStep = () => {
  const found = steps(cliSection()).find((s) => s.text.includes("Below 4.9.0, don't run `neon branches create`."));
  assert.ok(found, "the step with the below-4.9.0 stop not found");
  return found.text;
};

test("AC-601-4: neon.md says a missing Neon CLI, or a version that can't be read, counts as below 4.9.0 with the same stop", () => {
  const step = stopStep();
  assert.match(step, /Below 4\.9\.0, don't run `neon branches create`\./);
  assert.match(step, /No Neon CLI, or a `neon --version` you can't read, counts as below 4\.9\.0: the same stop\./);
});

test("AC-601-5: neon.md keeps `neon branches create` off even when its output is redirected or hidden", () => {
  assert.match(stopStep(), /The command stays off even with its output redirected or hidden\./);
});

test("AC-601-6: the below-4.9.0 stop step carries the On Full branch: list the update under Waiting on you and carry on without a branch", () => {
  const step = stopStep();
  assert.match(step, /counts as below 4\.9\.0/);
  assert.match(step, /On Full, list the update under "Waiting on you" in `docs\/state\.md` and carry on without a branch\./);
  assert.deepEqual(unbranched(step), [], "the step hands work to the person without an On Full branch");
});
