// #1739: the `suspicious-code-allow` lines in exfil-guarded.mjs cite #1470's security verdict for this file, not an
// older comment that never reviewed it. This keeps a later edit from putting the old link back.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const FILE = ".agents/skills/coordinate/scripts/exfil-guarded.mjs";
const VERDICT = "https://github.com/jsmigendevelopment/onRails/issues/1470#issuecomment-7522009774";
const OLD = "7448994683";

/** What is wrong with the allow lines in `text`, one entry per problem. */
function allowProblems(text) {
  const lines = text.split("\n").map((line, i) => ({ at: i + 1, line }));
  const allows = lines.filter(({ line }) => line.includes("suspicious-code-allow"));
  const problems = allows.length === 3 ? [] : [`${allows.length} allow lines, expected 3`];
  for (const { at, line } of allows) {
    if (!line.includes("suspicious-code-allow dynamic-exec:")) problems.push(`line ${at}: not a dynamic-exec allow`);
    if (!line.trimEnd().endsWith(VERDICT)) problems.push(`line ${at}: doesn't cite the #1470 verdict`);
  }
  for (const { at, line } of lines) if (line.includes(OLD)) problems.push(`line ${at}: cites ${OLD}`);
  return problems;
}

test("AC-1739-1: WHEN exfil-guarded.mjs is read THEN each of its three suspicious-code-allow dynamic-exec lines cites the verdict comment for this file on #1470, and none cites 7448994683", () => {
  const text = readFileSync(join(root, FILE), "utf8");
  assert.deepEqual(allowProblems(text), []);
  const oldBack = text.replace(VERDICT, `https://github.com/jsmigendevelopment/onRails/issues/1470#issuecomment-${OLD}`);
  assert.deepEqual(allowProblems(oldBack), ["line 32: doesn't cite the #1470 verdict", "line 32: cites 7448994683"]);
  assert.deepEqual(allowProblems(text.replace(` ${VERDICT}`, "")), ["line 32: doesn't cite the #1470 verdict"]);
});

test("AC-1739-3: WHEN the skills are synced and the bundle is checked THEN every copy matches", () => {
  for (const script of ["scripts/sync-skills.mjs", "cli/scripts/bundle.mjs"]) {
    const r = spawnSync(process.execPath, [join(root, script), "--check"], { cwd: root, encoding: "utf8", env: safeEnv() });
    assert.equal(r.status, 0, `${script}: ${r.stdout}${r.stderr}`);
  }
});
