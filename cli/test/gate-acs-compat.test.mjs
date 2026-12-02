// Tests for #1255: check-gate-acs.mjs reads an AC whose final group is exactly `(auto, negative)` or `(agent, negative)`
// as `(auto)` or `(agent)`, and every other input exactly as main does. fixtures/gate-acs-main.mjs is main's script at
// 1b4409c5, byte for byte except its one import path, so each comparison runs main's real code. Several cases carry
// over from PR #1243's compatibility tests (its review corners and the reviewers' inputs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { fake, put, safeEnv, tmp } from "./helpers.mjs";
import { readAcs as mainReadAcs } from "./fixtures/gate-acs-main.mjs";
import { readAcs } from "../../.agents/skills/issues/scripts/check-gate-acs.mjs";

const HEAD = fileURLToPath(new URL("../../.agents/skills/issues/scripts/check-gate-acs.mjs", import.meta.url));
const MAIN = fileURLToPath(new URL("fixtures/gate-acs-main.mjs", import.meta.url));
const owner = "fixture-owner";
const refusing = "- AC-1255-1: WHEN the blocked flag is passed THEN the input is refused.";
const catchAll = "- AC-1255-2: WHEN any other flag is passed THEN it is refused.";
const pair = (line) => `${refusing}\n${line}`;
const success = "1 issue read. No AC refuses an input without an AC for every other input.\n";
const failure = "#1255: AC-1255-1 refuses an input and no AC says what happens to every other input. Add `AC-<issue>-<n>: WHEN the input is not on the allowed list THEN it is refused`.\n";

function project() {
  const cwd = tmp();
  mkdirSync(join(cwd, ".onrails"));
  return { cwd, env: safeEnv({ HOME: cwd, USERPROFILE: cwd, ONRAILS_TRUSTED_ACCOUNTS: owner }) };
}
// Status and the raw bytes of stdout and stderr, so a changed line ending or a stray byte shows.
const run = (script, args, { cwd, env, input = "" }) => {
  const child = spawnSync(process.execPath, [script, ...args], { cwd, env, input, timeout: 10000 });
  assert.ifError(child.error);
  return { status: child.status, stdout: child.stdout.toString("latin1"), stderr: child.stderr.toString("latin1") };
};
const record = (body, number = 1255) => ({ number, title: "", author: { login: owner, type: "User" }, editor: null, lastEditedAt: null, body });

// Each body through head and main, as a file and as an offline GitHub record.
function both(body, where = project()) {
  const path = join(where.cwd, "1255-case.md");
  writeFileSync(path, body);
  const input = JSON.stringify([record(body)]);
  return [[[path], ""], [["--github"], input]].map(([args, stdin]) => ({
    head: run(HEAD, args, { ...where, input: stdin }),
    main: run(MAIN, args, { ...where, input: stdin }),
  }));
}

// Bodies with neither negative tag, including near misses of it. Each must read and print exactly as on main.
const UNTAGGED = [
  pair(catchAll),
  pair(catchAll.replace("AC-1255-2", "`agent` AC-1255-2")),
  pair(catchAll.replace("AC-1255-2", "AC-1255-2 (agent)")),
  pair(catchAll.replace("AC-1255-2", "`auto` AC-1255-2")),
  pair(catchAll.replace("AC-1255-2", "AC-1255-2 (auto)")),
  pair(`${catchAll} (auto)`),
  pair(`${catchAll} (agent)`),
  pair(`${catchAll} (optional context)`),
  pair(`${catchAll} (agent, negative, manual)`),
  pair(`${catchAll} (agent,\n  negative)`),
  pair(`${catchAll} (Agent, negative)`),
  pair(`${catchAll} (agent,negative)`),
  pair(`${catchAll} (agent, negative).`),
  pair(`${catchAll} **(agent, negative)**`),
  pair(`${catchAll}(agent, negative)`),
  pair(catchAll.replace(" THEN", " (agent) THEN")),
  pair(catchAll.replace(" THEN", " (agent)\n  THEN")),
  pair(`## Out of scope\n${catchAll}`),
  pair(`## Not in scope\n${catchAll}`),
  pair(`## Non-goals\n${catchAll}`),
  pair(`## Out-of-scope:\n${catchAll}`),
  `<!-- note -->\n${pair(`${catchAll} (auto)\r`)}`,
  pair(`${catchAll} <!-- unclosed`),
  `<!-- draft\n${pair(catchAll)}`,
  `The literal \\<!-- marks a comment.\n\n${pair(catchAll)}`,
  `The literal \`<!--\` starts a comment.\n\n${pair(catchAll)}`,
  `${pair(catchAll)}\r`,
  pair(catchAll).replaceAll("\n", "\r\n"),
  pair(catchAll).replaceAll("\n", "\r"),
  refusing,
  `${refusing}\n\n\`\`\`\n${catchAll}\n\`\`\``,
  `${refusing}\n> ${catchAll}`,
  "# A title\n\nNo checks here.\n",
  "",
  `Status: done\n\n${refusing}`,
];

test("AC-1255-2: WHEN any input has neither negative tag THEN status, stdout and stderr equal main's at 1b4409c5, byte for byte", () => {
  const where = project();
  for (const body of UNTAGGED) {
    assert.deepEqual(readAcs(body), mainReadAcs(body), JSON.stringify(body));
    for (const { head, main } of both(body, where)) assert.deepEqual(head, main, JSON.stringify(body));
  }
});

test("AC-1255-2: the CLI's own paths print as main: several files, done files, bad JSON, no issues", () => {
  const where = project();
  const files = UNTAGGED.slice(0, 4).map((body, i) => {
    const path = join(where.cwd, `${1260 + i}-file.md`);
    writeFileSync(path, body);
    return path;
  });
  const done = join(where.cwd, "1270-done.md");
  writeFileSync(done, `Status: done\n\n${refusing}`);
  const several = JSON.stringify(UNTAGGED.slice(0, 6).map((body, i) => record(body, 1280 + i)));
  for (const [args, input] of [[files, ""], [[...files, done], ""], [[done], ""], [["--github"], several],
    [["--github"], "not json"], [["--github"], "[]"], [[], several], [[], ""], [[join(where.cwd, "absent.md")], ""]]) {
    assert.deepEqual(run(HEAD, args, { ...where, input }), run(MAIN, args, { ...where, input }), args.join(" "));
  }
});

// A tagged body reads as main except the last AC's tag. `null` keeps main's tag and main's output.
const TAGGED = [
  ["AC-1255-1: WHEN an issue has a refusing AC and a catch-all tagged `(auto, negative)` THEN the gate passes it",
    [[pair(`${catchAll} (auto, negative)`), 0, "auto"], [pair(`${catchAll}\n  (auto, negative)`), 0, "auto"],
      [pair(`${catchAll} (auto, negative)  `), 0, "auto"], [pair(`${catchAll} (auto, negative)`).replaceAll("\n", "\r\n"), 0, "auto"]]],
  ["the class rule: a catch-all tagged `(agent, negative)` doesn't cover, on its line or a continuation",
    [[pair(`${catchAll} (agent, negative)`), 1, "agent"], [pair(`${catchAll}\n  (agent, negative)`), 1, "agent"],
      [pair(`${catchAll} (agent, negative)`).replaceAll("\n", "\r\n"), 1, "agent"],
      [pair(catchAll.replace("AC-1255-2", "`auto` AC-1255-2") + " (agent, negative)"), 1, "agent"]]],
  ["an explicit agent label wins over `(auto, negative)`, in both legacy positions",
    [[pair(catchAll.replace("AC-1255-2", "`agent` AC-1255-2") + " (auto, negative)"), 1, "agent"],
      [pair(catchAll.replace("AC-1255-2", "AC-1255-2 (agent)") + " (auto, negative)"), 1, "agent"]]],
  ["a tag that isn't the AC's final group, or that comment removal assembles or hides, reads as main",
    [[pair(`${catchAll} (agent, negative)\n  The result is logged.`), 0, null],
      [pair(`${catchAll} (agent,<!--\n--> negative)`), 0, null], [pair(`${catchAll} (agent,<!-- inline --> negative)`), 0, null],
      [pair(`${catchAll} (agent, negative) <!-- trailing -->`), 0, null], [pair(`${catchAll} <!-- (agent, negative)`), 0, null],
      [`${pair(catchAll)}\n<!--\n  (agent, negative)\n-->`, 0, null], [`${pair(catchAll)}\n\n> (agent, negative)`, 0, null]]],
  ["a comment marker on another line doesn't hide a tag: quoted, escaped, or never closed (that fails closed)",
    [[`The literal \`<!--\` starts a comment.\n\n${pair(`${catchAll} (agent, negative)`)}`, 1, "agent"],
      [`The literal \\<!-- marks a comment.\n\n${pair(`${catchAll} (agent, negative)`)}`, 1, "agent"],
      [`<!-- draft\n${pair(`${catchAll} (agent, negative)`)}`, 1, "agent"]]],
];

for (const [title, cases] of TAGGED) {
  test(`${title}`, () => {
    const where = project();
    for (const [body, status, tag] of cases) {
      const expected = mainReadAcs(body);
      if (tag) expected.at(-1).tag = tag;
      assert.deepEqual(readAcs(body), expected, JSON.stringify(body));
      const wanted = { status, stdout: status === 0 ? success : failure, stderr: "" };
      for (const { head, main } of both(body, where)) {
        assert.deepEqual(head, wanted, JSON.stringify(body));
        if (!tag) assert.deepEqual(head, main, JSON.stringify(body));
      }
    }
  });
}

test("readiness gets main's AC objects for every body, tagged or not", () => {
  for (const body of [...UNTAGGED, ...TAGGED.flatMap(([, cases]) => cases.map(([b]) => b))]) {
    assert.deepEqual(readAcs(body, { readiness: true }), mainReadAcs(body, { readiness: true }), JSON.stringify(body));
  }
});

// From PR #1243: file mode reads the same verdict whatever the path, line endings, PATH or caller's folder.
test("OS and shims: Unicode, spaces, CRLF, launcher shims and the caller's folder keep the file-mode verdict", () => {
  const where = project();
  const shims = tmp();
  const log = join(shims, "launcher.log");
  for (const name of ["git", "npm", "corepack", "pnpm"]) {
    fake(shims, name, '#!/usr/bin/env node\nrequire("node:fs").appendFileSync(process.env.FIXTURE_LAUNCH_LOG, process.argv[1]);\nprocess.exit(1);\n');
    put(shims, `${name}.cmd`, '@echo %~nx0>>"%FIXTURE_LAUNCH_LOG%"\r\n@exit /b 1\r\n');
  }
  put(where.cwd, "package.json", '{"packageManager":"pnpm@10.12.1"}\n');
  const env = safeEnv({ FIXTURE_LAUNCH_LOG: log, ONRAILS_TRUSTED_ACCOUNTS: owner }, { bins: [shims] });
  for (const [body, wanted] of [[pair(`${catchAll} (auto, negative)`), success], [pair(`${catchAll} (agent, negative)`), failure]]) {
    const simple = join(where.cwd, "1255-simple.md");
    const unicode = join(where.cwd, "1255-issue résumé 雪.md");
    writeFileSync(simple, body);
    writeFileSync(unicode, body.replaceAll("\n", "\r\n"));
    const direct = run(HEAD, [simple], where);
    assert.equal(direct.stdout, wanted);
    assert.deepEqual(run(HEAD, [unicode], { cwd: where.cwd, env }), direct);
    assert.deepEqual(run(HEAD, ["1255-simple.md"], { cwd: where.cwd, env }), direct);
  }
  assert.equal(existsSync(log), false);
});
