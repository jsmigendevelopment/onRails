import assert from "node:assert/strict";
import { once } from "node:events";
import { closeSync, existsSync, openSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "./child.mjs";
import { fake, safeEnv, tmp } from "./helpers.mjs";
import { parseLine, toLine, validate } from "../src/insights-record.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SKILL = ".agents/skills/pr-review/SKILL.md";
const SCRIPT = ".agents/skills/pr-review/scripts/check-review.mjs";
const SHA = "c".repeat(40);
const LIMIT = 64 * 1024;
const FIRST = "1. **must fix** Inspect the regression.";
const SECOND = "2. **must fix** Exercise the promised behaviour.";
const FIRST_EVIDENCE = [
  "Evidence for 1:", "- Category: regression", "- Location: app.mjs:14",
  "- Expected: main returns 200", "- Actual: head returns 500", "- Evidence: the same input on both revisions",
].join("\n");
const SECOND_EVIDENCE = [
  "Evidence for 2:", "- Category: ac-without-real-test", "- Location: AC-1177-2",
  "- Expected: the test fails on a broken result", "- Actual: it still passes", "- Evidence: the assertion checks only exit",
].join("\n");
const GOOD = [FIRST, SECOND, FIRST_EVIDENCE, SECOND_EVIDENCE];

function verdict(parts = [], result = "request changes", sha = SHA) {
  return [`Code review: ${result} @ ${sha}`, "Needs the person: no.", ...parts].join("\n\n") + "\n";
}

function reviewRecord(must, nice, result = "request changes", sha = SHA) {
  return {
    v: 1, kind: "review", at: "2026-11-27T14:32:00.000Z", pr: 40, sha, model: "unknown", effort: "unknown",
    round: 1, verdict: result === "approve" ? "pass" : "changes", must, nice,
  };
}

function reviewedVerdict(parts, must, nice = 0, result = "request changes", sha = SHA) {
  return verdict([...parts, toLine(reviewRecord(must, nice, result, sha))], result, sha);
}

function runNode(args, { cwd, env, input, stdin }) {
  const dir = tmp("review-io-");
  const output = join(dir, "stdout");
  const errors = join(dir, "stderr");
  const draft = join(dir, "stdin");
  writeFileSync(draft, input ?? "");
  const inFd = stdin ?? openSync(draft, "r");
  const outFd = openSync(output, "w");
  const errFd = openSync(errors, "w");
  try {
    const result = spawnSync(process.execPath, args, { cwd, env, stdio: [inFd, outFd, errFd], timeout: 5000 });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    return { status: result.status, stdout: readFileSync(output, "utf8"), stderr: readFileSync(errors, "utf8") };
  } finally {
    if (stdin === undefined) closeSync(inFd);
    closeSync(outFd);
    closeSync(errFd);
  }
}

function check(input, { root = ROOT, path = SCRIPT, cwd = root, env = safeEnv(), stdin } = {}) {
  return runNode([resolve(root, path), "--sha", SHA], { cwd, env, input, stdin });
}

function passed(result) {
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, new RegExp(SHA));
}

function rejected(result) {
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout, "");
  assert.doesNotMatch(result.stderr, /MODULE_NOT_FOUND/);
  return result.stderr;
}

test("AC-1177-1: two must-fix findings pass with their numbered evidence, in either order", () => {
  passed(check(reviewedVerdict(GOOD, 2)));
  passed(check(reviewedVerdict([SECOND, FIRST, FIRST_EVIDENCE, SECOND_EVIDENCE], 2)));
});

test("AC-1177-2: a missing category or evidence is attributed to finding 2", () => {
  for (const field of ["Category", "Evidence"]) {
    const broken = SECOND_EVIDENCE.replace(new RegExp(`^- ${field}:.*\\n?`, "m"), "");
    const error = rejected(check(reviewedVerdict([SECOND, FIRST, FIRST_EVIDENCE, broken], 2)));
    assert.match(error, new RegExp(`finding 2:.*${field}`, "i"));
    assert.doesNotMatch(error, /finding 1:/);
  }
  assert.match(rejected(check(reviewedVerdict([FIRST, SECOND, FIRST_EVIDENCE], 2))), /finding 2:.*missing evidence/i);
});

test("AC-1177-2: numbered must-fix findings with either colon placement require evidence", () => {
  for (const label of ["**must fix**:", "**must fix:**"]) {
    const second = `2. ${label} The guard failed.`;
    const error = rejected(check(reviewedVerdict([FIRST, second, FIRST_EVIDENCE], 2)));
    assert.match(error, /finding 2:.*missing evidence/i);
    passed(check(reviewedVerdict([FIRST, second, FIRST_EVIDENCE, SECOND_EVIDENCE], 2)));
  }
  const malformed = "2. **must fix**The guard failed.";
  assert.match(rejected(check(reviewedVerdict([FIRST, malformed, FIRST_EVIDENCE], 1))), /finding 2:.*syntax/i);
});

test("AC-1177-2: a character reference in the label names finding 2", () => {
  const second = "2. **must&nbsp;fix** The guard failed.";
  const error = rejected(check(reviewedVerdict([FIRST, FIRST_EVIDENCE, second], 1)));
  assert.match(error, /finding 2:.*plain text/i);
});

test("AC-1177-2: a quoted comment cannot hide the next finding", () => {
  const error = rejected(check(reviewedVerdict([FIRST, FIRST_EVIDENCE, "> <!-- note", SECOND], 1)));
  assert.match(error, /finding 2:.*missing evidence/i);
});

test("AC-1177-2: an invisible character reference cannot supply evidence", () => {
  const evidence = SECOND_EVIDENCE.replace(/- Evidence:.*/, "- Evidence: &NoBreak;");
  const error = rejected(check(reviewedVerdict([FIRST, SECOND, FIRST_EVIDENCE, evidence], 2)));
  assert.match(error, /finding 2:.*evidence.*plain text/i);
});

test("AC-1177-2: plain finding syntax requires exact labels and printable evidence", () => {
  for (const label of ["**Must fix**", "**must fix**", "**must\tfix**"]) {
    const draft = reviewedVerdict([FIRST, `2. ${label} The guard failed.`, FIRST_EVIDENCE, SECOND_EVIDENCE], 2);
    assert.match(rejected(check(draft)), /finding 2:.*syntax/i);
  }
  for (const value of ["\u0007", "\u3164", "visible\u2060 text", "\ufeffvisible text"]) {
    const evidence = SECOND_EVIDENCE.replace(/- Evidence:.*/, "- Evidence: " + value);
    const draft = reviewedVerdict([FIRST, SECOND, FIRST_EVIDENCE, evidence], 2);
    assert.match(rejected(check(draft)), /finding 2:.*evidence/i);
  }
});

test("AC-1177-2: markup without visible evidence is attributed to the correct field and finding", () => {
  const emptyEvidence = SECOND_EVIDENCE.replace(/- Evidence:.*/, "- Evidence: <!-- pending -->");
  assert.match(rejected(check(reviewedVerdict([FIRST, SECOND, FIRST_EVIDENCE, emptyEvidence], 2))), /finding 2:.*evidence is required/i);

  const emptyFields = SECOND_EVIDENCE
    .replace(/- Expected:.*/, '- Expected: <span title="nothing > here"></span>')
    .replace(/- Actual:.*/, "- Actual: &nbsp; &#x200b; [](#details)")
    .replace(/- Evidence:.*/, "- Evidence: <!-- pending\nuntil tomorrow -->");
  const errors = rejected(check(reviewedVerdict([FIRST, SECOND, FIRST_EVIDENCE, emptyFields], 2)));
  for (const field of ["expected", "actual", "evidence"]) {
    assert.match(errors, new RegExp("finding 2:.*" + field + " is required", "i"));
  }
  assert.match(rejected(check(reviewedVerdict([FIRST, SECOND, FIRST_EVIDENCE, "<!--\n" + SECOND_EVIDENCE + "\n-->"], 2))),
    /finding 2:.*missing evidence/i);

  const commentWithFence = "<!--\n\x60\x60\x60 -->";
  assert.match(rejected(check(reviewedVerdict([FIRST, FIRST_EVIDENCE, commentWithFence, SECOND], 2))), /finding 2:.*missing evidence/i);

  for (const evidence of ["<!-- pending --> <em>the output shows a failure</em>", "\x60<!-- output -->\x60"]) {
    const markup = SECOND_EVIDENCE.replace(/- Evidence:.*/, "- Evidence: " + evidence);
    assert.match(rejected(check(reviewedVerdict([FIRST, SECOND, FIRST_EVIDENCE, markup], 2))), /finding 2:.*evidence.*plain text/i);
  }
  const visible = SECOND_EVIDENCE.replace(/- Evidence:.*/, "- Evidence: `status=500` in the output");
  passed(check(reviewedVerdict([FIRST, SECOND, FIRST_EVIDENCE, visible], 2)));
  const extraField = SECOND_EVIDENCE + "\n- Eviden&#99;e: another result";
  assert.match(rejected(check(reviewedVerdict([FIRST, SECOND, FIRST_EVIDENCE, extraField], 2))), /finding 2:.*evidence.*plain text/i);
});

test("AC-1177-2: duplicate and unmatched numbers cannot borrow evidence", () => {
  const moved = SECOND_EVIDENCE.replace("for 2:", "for 3:");
  const wrongNumber = rejected(check(reviewedVerdict([SECOND, FIRST, moved, FIRST_EVIDENCE], 2)));
  assert.match(wrongNumber, /finding 2:.*missing evidence/i);
  assert.match(wrongNumber, /finding 3:.*no numbered finding/i);

  const borrowed = FIRST_EVIDENCE.replace("for 1:", "for 2:");
  assert.match(rejected(check(reviewedVerdict([FIRST, SECOND, FIRST_EVIDENCE, borrowed], 2))), /finding 2:.*duplicates finding 1/i);
  assert.match(rejected(check(reviewedVerdict([...GOOD, SECOND], 2))), /finding 2:.*duplicates/i);
  assert.match(rejected(check(reviewedVerdict([...GOOD, SECOND_EVIDENCE], 2))), /finding 2:.*duplicates/i);
  assert.match(rejected(check(reviewedVerdict([...GOOD, FIRST_EVIDENCE.replace("for 1:", "for 0:")], 2))), /finding 0:.*positive/i);
});

test("AC-1177-2: every malformed finding is named in a single run", () => {
  const first = FIRST_EVIDENCE.replace("- Location: app.mjs:14\n", "");
  const second = SECOND_EVIDENCE.replace("- Actual: it still passes\n", "");
  const error = rejected(check(reviewedVerdict([SECOND, FIRST, second, first], 2)));
  assert.match(error, /finding 1:.*location/i);
  assert.match(error, /finding 2:.*actual/i);
});

test("AC-1177-3: linked follow-ups, or zero findings, allow approval", () => {
  passed(check(reviewedVerdict([], 0, 0, "approve")));
  passed(check(reviewedVerdict([
    "1. **nice to have** Explain the setting (#123).",
    "2. **nice to have** [Add an example](https://github.com/org/repo/issues/456).",
  ], 0, 2, "approve")));
  assert.match(rejected(check(reviewedVerdict(["1. **nice to have** Link needed."], 0, 1, "approve"))), /finding 1:.*link/i);
});

test("AC-1177-3: follow-up references only count outside code spans", () => {
  for (const reference of ["`see #123 for an example`", "``https://github.com/org/repo/issues/456 `example```"]) {
    const followUp = `1. **nice to have** Explain ${reference}.`;
    assert.match(rejected(check(reviewedVerdict([followUp], 0, 1, "approve"))), /finding 1:.*link/i);
  }
  const linked = "1. **nice to have** Explain `the setting` in #123.";
  passed(check(reviewedVerdict([linked], 0, 1, "approve")));
});

test("AC-1177-4: a mandatory stop uses its stop name instead of a category", () => {
  const stop = FIRST_EVIDENCE.replace("Category: regression", "Stop: failed-required-guard");
  passed(check(reviewedVerdict([FIRST, stop], 1)));
  const followUp = "1. **nice to have** Address the failed guard (#123).";
  assert.match(rejected(check(reviewedVerdict([followUp, stop], 0, 1, "approve"))), /finding 1:.*mandatory stop/i);
  assert.match(rejected(check(reviewedVerdict([FIRST, stop.replace("failed-required-guard", "unknown")], 1))), /finding 1:.*stop/i);
});

function documentedCommand(root = ROOT, skill = SKILL) {
  const text = readFileSync(join(root, skill), "utf8");
  return /^node (\S+\/check-review\.mjs) --sha FULL_HEAD_SHA < verdict\.md$/m.exec(text)?.[1];
}

function assertMinimumEvidence(rule) {
  for (const check of [
    /\x60regression\x60.*same input on current main and the exact head.*both revisions and show what got worse/,
    /\x60claim-bypass\x60.*trusted title, AC or explicit requirement.*reachable counterexample on the head/,
    /\x60ac-without-real-test\x60.*\x60auto\x60 AC.*missing test or an assertion that would pass with the promised behaviour broken/,
    /\x60weakened-test\x60.*a value that used to fail and now passes.*raised time or CPU limit always counts as weakening unless the trusted issue changes the promised budget/,
    /\x60broken-check\x60.*required check.*exact head.*observed failure.*establish its cause/,
  ]) assert.match(rule, check);
}

test("AC-1177-5: the normal-lane rule requires evidence and a passing local check before posting", () => {
  const text = readFileSync(join(ROOT, SKILL), "utf8");
  const normal = text.indexOf("**Normal-lane merge rule.**");
  assert.ok(normal > text.indexOf("**Mandatory stops.**"));
  const rule = text.slice(normal);
  assert.match(rule, /^\*\*Normal-lane merge rule\.\*\* Apply mandatory stops first/);
  assertMinimumEvidence(rule);
  for (const check of [
    /category, file and line or missing AC ID, expected and actual results, and evidence/,
    /Link each follow-up on its finding/,
    /Before posting, run this command/,
    /Fix every error.*run the check again.*Post the checked draft only after the check exits 0/s,
  ]) assert.match(rule, check);
  const path = documentedCommand();
  assert.equal(path, SCRIPT);
  passed(check(reviewedVerdict(GOOD, 2), { path }));
});

test("AC-1177-5: removing any category's minimum evidence fails the skill rule check", () => {
  const text = readFileSync(join(ROOT, SKILL), "utf8");
  const rule = text.slice(text.indexOf("**Normal-lane merge rule.**"));
  const removals = {
    regression: ["and show what got worse", "same input", "current main", "exact head", "both revisions"],
    "claim-bypass": ["trusted title", "AC", "explicit requirement", "reachable counterexample", "on the head"],
    "ac-without-real-test": ["auto", "missing test", "an assertion", "would pass with the promised behaviour broken"],
    "weakened-test": ["a value", "used to fail", "now passes", "raised time or CPU limit", "unless the trusted issue changes the promised budget"],
    "broken-check": ["required check", "exact head", "observed failure", "establish its cause"],
  };
  for (const [category, phrases] of Object.entries(removals)) {
    const line = rule.split("\n").find((entry) => entry.includes("(\x60" + category + "\x60)"));
    assert.ok(line, category);
    for (const phrase of phrases) {
      assert.ok(line.includes(phrase), phrase);
      const edited = rule.replace(line, line.replace(phrase, ""));
      assert.throws(() => assertMinimumEvidence(edited), { code: "ERR_ASSERTION" }, category + " requires " + phrase);
    }
  }
});

test("AC-1177-6: a historical review without findings still validates and round-trips", () => {
  const old = JSON.parse(readFileSync(join(ROOT, "docs/insights/2026-11-27/2356-review-434-41aca4.json"), "utf8"));
  assert.equal(old.pr, 434);
  assert.equal(old.sha, "30053bce9ecd60d0df814e0faf930d17618c11fd");
  assert.equal(old.round, 1);
  assert.equal(old.verdict, "changes");
  assert.equal(old.must, 1);
  assert.equal(old.nice, 2);
  assert.equal(Object.hasOwn(old, "findings"), false);
  assert.deepEqual(validate(old), []);
  assert.deepEqual(parseLine(toLine(old)), old);
});

test("N1: code fences hide decoy findings and their contents, including in Markdown containers", () => {
  const fenced = [
    "\x60\x60\x60\x60md\n1. **must fix** decoy\n\x60\x60\x60\n2. **must fix** decoy\n\x60\x60\x60\x60\x60",
    "> ~~~md\n> 1. **must fix** decoy\n> ~~~~ extra\n> 2. **must fix** decoy\n> ~~~~",
    "- Supporting excerpt\n\t\x60\x60\x60md\n  1. **must fix** decoy\n\t\x60\x60\x60",
    "> -\t~~~~md\n>\t  2. **must fix** decoy\n>\t  ~~~~",
    "- \x60\x60\x60md\n  1. **must fix** decoy",
  ];
  for (const example of fenced) passed(check(reviewedVerdict([example, ...GOOD], 2)));
  const onlyFenced = `> - Snippet\n>   ~~~~md\n${SECOND_EVIDENCE.replace(/^/gm, ">   ")}\n>   ~~~~`;
  assert.match(rejected(check(reviewedVerdict([FIRST, FIRST_EVIDENCE, onlyFenced, SECOND], 2))), /finding 2:.*missing evidence/i);

  const fields = SECOND_EVIDENCE.replace(/^Evidence for 2:\n/, "");
  const onlyFencedFields = `Evidence for 2:\n\x60\x60\x60md\n${fields}\n\x60\x60\x60`;
  assert.match(rejected(check(reviewedVerdict([FIRST, SECOND, FIRST_EVIDENCE, onlyFencedFields], 2))), /finding 2:.*evidence is required/i);
});

test("N2: LF and CRLF drafts keep Unicode evidence and Windows locations from stdin files", () => {
  const dir = tmp("review input ");
  const file = join(dir, "draft with spaces.md");
  const unicode = FIRST_EVIDENCE.replace("app.mjs:14", "C:\\Program Files\\texte.mjs:14").replace("same input", "même entrée 🧪");
  const draft = reviewedVerdict([FIRST, unicode], 1);
  for (const text of [draft, draft.replaceAll("\n", "\r\n")]) {
    writeFileSync(file, text);
    const fd = openSync(file, "r");
    try {
      passed(check(undefined, { stdin: fd }));
    } finally {
      closeSync(fd);
    }
  }
});

test("N3: invalid or truncated UTF-8 and an oversized multibyte draft have distinct errors", () => {
  const header = Buffer.from(reviewedVerdict([], 0, 0, "approve"));
  for (const bytes of [[0xc3, 0x28], [0xf0, 0x9f]]) {
    assert.match(rejected(check(Buffer.concat([header, Buffer.from(bytes)]))), /UTF-8/);
  }
  const padding = LIMIT - header.length;
  const exact = Buffer.concat([header, Buffer.from("é".repeat(Math.floor(padding / 2)) + "x".repeat(padding % 2))]);
  assert.equal(exact.length, LIMIT);
  passed(check(exact));
  assert.match(rejected(check(Buffer.concat([exact, Buffer.from("x")]))), new RegExp(`${LIMIT} bytes`));
});

function pipe(errorFile) {
  const fd = openSync(errorFile, "w");
  try {
    return spawn(process.execPath, [join(ROOT, SCRIPT), "--sha", SHA], {
      env: safeEnv(), stdio: ["pipe", "ignore", fd], timeout: 5000,
    });
  } finally {
    closeSync(fd);
  }
}

test("N3: UTF-8 can span writes and the byte limit rejects a pipe before EOF", { timeout: 10000 }, async () => {
  const dir = tmp("review-pipe-");
  const splitError = join(dir, "split");
  const sizeError = join(dir, "size");
  const split = pipe(splitError);
  const oversized = pipe(sizeError);
  try {
    const closed = once(split, "close");
    const stream = Buffer.from(reviewedVerdict(["🧪"], 0, 0, "approve"));
    const cut = stream.indexOf(0xf0) + 2;
    const writing = new Promise((done, fail) => split.stdin.write(stream.subarray(0, cut), (error) => error ? fail(error) : done()));
    await writing;
    split.stdin.end(stream.subarray(cut));
    assert.deepEqual(await closed, [0, null], readFileSync(splitError, "utf8"));

    const rejected = once(oversized, "close");
    oversized.stdin.write(Buffer.alloc(LIMIT + 1), () => {});
    assert.deepEqual(await rejected, [1, null]);
    assert.equal(oversized.stdin.writableEnded, false, "the writer never sent EOF");
    assert.match(readFileSync(sizeError, "utf8"), new RegExp(`${LIMIT} bytes`));
  } finally {
    split.kill();
    oversized.kill();
  }
});

test("N4: the checker rejects a wrong head or a verdict that contradicts its findings", () => {
  assert.match(rejected(check(reviewedVerdict(GOOD, 2, 0, "request changes", "d".repeat(40)))), new RegExp(`head ${SHA}`));
  assert.match(rejected(check(reviewedVerdict(GOOD, 2, 0, "approve"))), /finding 1:.*request changes/i);
  assert.match(rejected(check(reviewedVerdict([], 0))), /request changes.*must fix/i);
});

test("N4: a draft needs no Git checkout, clock, npm or record writer", () => {
  const cwd = tmp("review-cwd-");
  const bin = tmp("review-bin-");
  for (const name of ["git", "npm", "corepack"]) {
    fake(bin, name, "#!/bin/sh\nprintf called > called\nexit 12\n");
    fake(bin, `${name}.cmd`, "@echo called>called\n@exit /b 12\n");
  }
  const env = safeEnv({
    CLAUDE_PROJECT_DIR: join(cwd, "absent"), GIT_DIR: join(cwd, "no-git"),
    ONRAILS_NOW: "bad clock", npm_config_prefix: join(cwd, "no-npm"),
  }, { bins: [bin], cwd });
  passed(check(reviewedVerdict(GOOD, 2), { cwd, env }));
  assert.deepEqual(readdirSync(cwd), []);
});

test("N5: a corrected draft passes for the same reviewed SHA", () => {
  const error = rejected(check(reviewedVerdict([FIRST, SECOND, FIRST_EVIDENCE], 2)));
  assert.match(error, /finding 2:/);
  passed(check(reviewedVerdict(GOOD, 2)));
});

function generatedFooter() {
  const writer = join(ROOT, ".agents/skills/coordinate/scripts/insights.mjs");
  const commands = [
    ["job", "job=review-code", "outcome=fail", "send_back=review-must"],
    ["review", "round=1", "verdict=changes", "must=2", "nice=0", "categories=tests,bugs"],
    ["check", 'commands=[{"name":"npm test","result":"pass","seconds":1}]', "state=success", "failed_step=null", "flaky_rerun=false"],
  ];
  const env = safeEnv({ ONRAILS_NOW: "2026-11-27T14:32:00Z", CLAUDE_PROJECT_DIR: undefined });
  const lines = [];
  for (const args of commands) {
    const r = runNode([writer, "line", ...args, "pr=40", `sha=${SHA}`], { cwd: ROOT, env });
    assert.equal(r.status, 0, r.stderr);
    lines.push(r.stdout.trimEnd());
  }
  return lines;
}

test("C7: the generated review footer must match the draft SHA, verdict and finding counts", () => {
  const [, footer] = generatedFooter();
  const review = parseLine(footer);
  const parts = [FIRST, FIRST_EVIDENCE];
  assert.match(rejected(check(verdict([...parts, footer]))), /review footer.*must/i);

  const matching = { ...review, must: 1 };
  passed(check(verdict([...parts, toLine(matching)])));
  for (const [field, wrong] of Object.entries({ sha: "d".repeat(40), verdict: "pass", nice: 1 })) {
    const mismatched = toLine({ ...matching, [field]: wrong });
    const error = rejected(check(verdict([...parts, toLine(matching), mismatched])));
    assert.match(error, new RegExp("review footer.*" + field, "i"));
  }

  const followUp = "2. **nice to have** Explain the setting (#123).";
  passed(check(verdict([...parts, followUp, toLine({ ...matching, nice: 1 })])));
  passed(check(verdict([toLine({ ...matching, verdict: "pass", must: 0 })], "approve")));
});

test("C7: an approval requires a generated review footer", () => {
  assert.match(rejected(check(verdict([], "approve"))), /review footer.*required/i);
});

test("C7: a review footer without round fails the insights reader and the checker", () => {
  const { round, ...missingRound } = reviewRecord(0, 0, "approve");
  assert.equal(round, 1);
  const footer = toLine(missingRound);
  assert.equal(parseLine(footer), null);
  assert.match(rejected(check(verdict([footer], "approve"))), /review footer/i);
});

test("C7: the complete normal-lane verdict keeps the standard job, review and check footer", () => {
  const footer = generatedFooter();
  const body = verdict([...GOOD, `Checks: pass @ ${SHA}`, footer.join("\n")]);
  if (process.env.ONRAILS_1177_BASE_PROBE !== "1") passed(check(body));
  const found = body.split("\n").map(parseLine).filter(Boolean);
  assert.deepEqual(found.map((record) => record.kind), ["job", "review", "check"]);
  for (const record of found) {
    assert.equal(record.sha, SHA);
    assert.equal(record.pr, 40);
    assert.deepEqual(validate(record), []);
  }
  assert.equal(found[1].round, 1);
  assert.equal(found[1].must, 2);
});

test("C6: the npm and plugin manifests ship and run the reviewer command from both bundled copies", () => {
  const isBase = process.env.ONRAILS_1177_BASE_PROBE === "1";
  for (const kit of ["cli/kit", "plugin/cli/kit"]) {
    const { core } = JSON.parse(readFileSync(join(ROOT, kit, "manifest.json"), "utf8"));
    const root = join(ROOT, kit, "files/core");
    for (const mirror of [".agents", ".claude"]) {
      const skill = SKILL.replace(".agents", mirror);
      assert.ok(core[skill], `${kit}: ${skill}`);
      const script = SCRIPT.replace(".agents", mirror);
      if (isBase) {
        assert.equal(core[script], undefined);
        assert.equal(existsSync(join(root, script)), false);
      } else {
        assert.ok(core[script], `${kit}: ${script}`);
        assert.equal(documentedCommand(root, skill), SCRIPT);
        passed(check(reviewedVerdict(GOOD, 2), { root, path: script }));
      }
    }
    if (!isBase) passed(check(reviewedVerdict(GOOD, 2), { root, path: documentedCommand(root) }));
  }
});
