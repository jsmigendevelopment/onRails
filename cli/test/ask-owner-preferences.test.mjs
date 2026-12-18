// #2552: "Who you're working with" lives in ask, not in the always-loaded AGENTS.md. AGENTS.md keeps one line that
// routes the first reply to it; ask's section runs the voice check once and loads references/voice.md only for
// voice or both. Proof: a both-input fixture must select the voice reference, a typing-only control must not.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const ASK = ".agents/skills/ask/SKILL.md";
const text = (p) => readFileSync(`${ROOT}${p}`, "utf8");
const section = (md, heading) => md.split(/^## /m).find((s) => s.startsWith(heading)) ?? "";
const count = (s, re) => (s.match(new RegExp(re, "g")) ?? []).length;

/** The `input` voice.mjs reports for a temp home whose personal profile says `input`. */
function recordedInput(input) {
  const home = tmp(), project = tmp();
  put(home, ".onrails/profile.toml", `[me]\ninput = "${input}"\n`);
  const r = spawnSync(process.execPath, [`${ROOT}.agents/skills/ask/scripts/voice.mjs`], { cwd: project, encoding: "utf8", env: safeEnv({ HOME: home, USERPROFILE: home }, { cwd: project }) });
  assert.equal(r.status, 0, r.stderr);
  return /^input: (\w+)$/m.exec(r.stdout)?.[1];
}

/** Whether ask's section tells the agent to read references/voice.md for this input. */
function selectsVoice(who, input) {
  const line = who.split("\n").find((l) => /voice\.mjs/.test(l)) ?? "";
  const load = /For voice or both, read `references\/voice\.md`/.test(line) && ["voice", "both"].includes(input);
  const skip = /For typing or unset, skip it/.test(line) && ["typing", "unset"].includes(input);
  assert.ok(load !== skip, `the section decides ${input} one way: ${line}`);
  return load;
}

test("AC-2552-1: WHEN the first interaction resolves ask with a voice profile THEN the voice reference is still selected once without loading the full introductory section at startup", () => {
  for (const agents of ["AGENTS.md", "plugin/cli/kit/files/core/AGENTS.md"]) {
    const md = text(agents);
    assert.doesNotMatch(md, /^## Who you're working with/m, `${agents} no longer carries the section`);
    assert.doesNotMatch(md, /voice\.mjs/, `${agents} runs no voice check at startup`);
    const route = md.split("\n").filter((l) => /`ask`'s "Who you're working with"/.test(l));
    assert.equal(route.length, 1, `${agents} keeps one route line`);
    assert.match(route[0], /first reply/);
    for (const topic of [/plain words/, /voice check/, /recorded preferences/]) assert.match(route[0], topic);
  }
  assert.match(text("CLAUDE.md"), /^@AGENTS\.md$/m, "Claude Code loads the same route");

  for (const copy of [".claude/skills/ask/SKILL.md", "plugin/cli/kit/files/core/.agents/skills/ask/SKILL.md", "plugin/cli/kit/files/core/.claude/skills/ask/SKILL.md"]) {
    assert.equal(text(copy), text(ASK), `${copy} matches ${ASK}`);
  }
  const who = section(text(ASK), "Who you're working with");
  assert.equal(count(who, "voice\\.mjs"), 1, "the voice check runs once");
  assert.match(who, /once per session/);
  assert.match(who, /plain words/);
  assert.match(who, /`\[me\]` in `docs\/profile\.toml` and `~\/\.onrails\/profile\.toml`/);

  const both = recordedInput("both");
  assert.equal(both, "both");
  assert.equal(selectsVoice(who, both), true, "a both-input profile selects the voice reference");
  const typing = recordedInput("typing");
  assert.equal(typing, "typing");
  assert.equal(selectsVoice(who, typing), false, "the text-only control does not");
});
