import assert from "node:assert/strict";
import { mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { auth, capture, check, fixture, guide, person } from "./agent-identity-fakes.mjs";
import { put, unixOnly } from "./helpers.mjs";

test("AC-932-6: afk and coordinate refuse on Full and give an FYI below Full", unixOnly, () => {
  const command = "node .agents/skills/ask/scripts/preflight-identity.mjs --unattended";
  for (const skill of ["afk", "coordinate"]) {
    const text = readFileSync(new URL(`../../.agents/skills/${skill}/SKILL.md`, import.meta.url), "utf8");
    const beforeStart = text.split(skill === "afk" ? "**Check usage**" : "**One sweep timer,**")[0];
    assert.ok(beforeStart.includes(command), `${skill} must check before starting unattended work`);
  }
  const full = fixture().run(["--unattended"]);
  assert.equal(full.status, 1);
  assert.ok(full.stdout.includes(guide));
  assert.match(full.stdout, /broad.*refused/i);
  assert.equal(full.stdout.trim().split("\n").length, 1);
  for (const level of ["recommended", "hands-on", "custom"]) {
    const below = fixture({ level }).run(["--unattended"]);
    assert.equal(below.status, 0);
    assert.match(below.stdout, /FYI.*broad/i);
  }
  const narrow = fixture({ user: auth(person) }).run(["--unattended"]);
  assert.equal(narrow.status, 0);
  assert.match(narrow.stdout, /\bnarrow\b/);
});

test("AC-932-6: an absent automation section uses the profile default or Recommended", unixOnly, () => {
  for (const [profile, code, verdict] of [
    ['[defaults]\nautomation = "recommended"\n', 0, /FYI.*\bbroad\b/],
    ['[defaults]\nautomation = "full"\n', 1, /\bbroad\b.*refused on Full/i],
    [undefined, 0, /FYI.*\bbroad\b/],
  ]) {
    const project = fixture({ profile });
    put(project.dir, "docs/stack.md", "## Risk dial\n\nMove fast\n");
    const result = project.run(["--unattended"]);
    assert.equal(result.status, code);
    assert.match(result.stdout, verdict);
  }
});

for (const [skill, next] of [["afk", "presence timers"], ["coordinate", "timers dispatch"]]) {
  test(`AC-932-6: ${skill} gates ${next} on a successful explicit verdict`, unixOnly, () => {
    const text = readFileSync(new URL(`../../.agents/skills/${skill}/SKILL.md`, import.meta.url), "utf8");
    const start = text.split(skill === "afk" ? "**Check usage**" : "**One sweep timer,**")[0];
    const command = /\x60\x60\x60sh\n([^]*?)\n[ \t]*\x60\x60\x60/.exec(start)?.[1];
    assert.ok(command, `${skill} needs an executable gate before ${next}`);
    const run = (level, stub) => {
      const project = fixture({ level });
      const scripts = ".agents/skills/ask/scripts";
      if (stub === undefined) {
        mkdirSync(join(project.dir, dirname(scripts)), { recursive: true });
        symlinkSync(dirname(fileURLToPath(check)), join(project.dir, scripts), "dir");
      } else put(project.dir, `${scripts}/preflight-identity.mjs`, stub);
      return capture("/bin/sh", ["-c", `${command}\nprintf '%s\\n' '${next}'`], project.dir, project.env);
    };
    const full = run("full");
    assert.equal(full.status, 1);
    assert.match(full.stdout, /\bbroad\b.*refused/i);
    assert.ok(!full.stdout.includes(next));
    for (const stub of [
      "",
      'process.stdout.write("probe completed\\n");',
      'process.stdout.write("FYI · GitHub agent identity · \\n");',
      'process.stdout.write("GitHub agent identity · narrow\\n"); process.exitCode = 1;',
    ]) {
      const silent = run("full", stub);
      assert.equal(silent.status, 1);
      assert.ok(!silent.stdout.includes(next));
    }
    const below = run("recommended");
    assert.equal(below.status, 0);
    assert.match(below.stdout, /FYI.*\bbroad\b/);
    assert.ok(below.stdout.includes(next));
  });
}
