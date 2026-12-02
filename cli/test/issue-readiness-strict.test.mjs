import assert from "node:assert/strict";
import { closeSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { cpuMicros } from "./scan-growth.mjs";

const skill = new URL("../../.agents/skills/issues/", import.meta.url);
const script = new URL("scripts/check-issue-readiness.mjs", skill);
const basePath = process.env.ONRAILS_1201_BASE_READINESS;
const baseline = basePath ? pathToFileURL(basePath) : new URL("fixtures/issue-readiness-main.mjs", import.meta.url);
const baseControl = process.env.ONRAILS_1201_BASE_CONTROL === "1";
const fields = [
  "Callers rely on: Opening a list shows the caller's items.",
  "Boundary: The list can contain zero items.",
  "Reproduce: Run the list tests with an empty list fixture.",
];
const negative = "- AC-1201-1: WHEN the list is empty THEN it shows the empty state. (auto, negative)";
const checks = "## Acceptance checks\n\n- AC-1201-3: WHEN a caller opens the list THEN it shows their items. (auto)\n";
const scope = "## Out of scope\n\n- Editing items.\n";
const issue = (markers, check) => `${markers.join("\n")}\n\n${checks}${check}\n\n${scope}`;

function readinessRunner() {
  const dir = tmp();
  const inputFile = join(dir, "stdin");
  const errorFile = join(dir, "stderr");
  return (input, args = []) => {
    writeFileSync(inputFile, input);
    const stdin = openSync(inputFile, "r");
    const stderr = openSync(errorFile, "w");
    try {
      const result = spawnSync(process.execPath, [fileURLToPath(script), ...args], {
        stdio: [stdin, "ignore", stderr], env: safeEnv(), timeout: 5000,
      });
      assert.ifError(result.error);
      return { status: result.status, stderr: readFileSync(errorFile, "utf8") };
    } finally {
      closeSync(stdin);
      closeSync(stderr);
    }
  };
}

test("AC-1201-1: WHEN no AC line ends with a negative tag THEN strict readiness exits 1 and names it", () => {
  const run = readinessRunner();
  for (const check of [
    "",
    "- AC-1201-1: WHEN the list is empty THEN it does not show a spinner. (auto)",
    "- AC-1201-1: WHEN the list is empty THEN it shows the label `No items`. (auto)",
    negative.replace(" (auto, negative)", " (auto, non-negative)"),
    negative.replace(" (auto, negative)", " (negative) in the status. (auto)"),
    negative.replace(" (auto, negative)", " (auto, negative) plus a note"),
    negative.replace("(auto, negative)", "(negative, auto))"),
    "- AC-1201-1: WHEN the list is empty THEN (auto, negative)",
    negative.replace("(auto, negative)", "(auto,\n  negative)"),
    `\`\`\`md\n${negative}\n\`\`\``,
    `> ${negative}`,
    `\n    ${negative}`,
    negative.replace("- AC-1201-1:", "- Note:"),
  ]) {
    const result = run(issue(fields, check), ["--strict"]);
    assert.equal(result.status, 1, check);
    assert.match(result.stderr, /Missing negative tag on an acceptance check\./, check);
  }
});

test("AC-1201-1: strict names every unsupported or missing tag list by AC ID", () => {
  const run = readinessRunner();
  const check = "- AC-1201-2: WHEN a caller opens the list THEN it shows their items.";
  for (const list of ["(negative)", "(auto, manual)", "(auto, auto)", "(auto, negative, negative)",
    "(negative, auto)", "(agent, negative, manual)", "(AUTO)", "(auto,negative)", "(agent)", "(auto)", ""]) {
    const result = run(issue(fields, `${negative}\n${check} ${list}`), ["--strict"]);
    if (list === "(auto)" || list === "(agent)") {
      assert.deepEqual(result, { status: 0, stderr: "" });
    } else {
      assert.equal(result.status, 1, list);
      assert.ok(result.stderr.includes("AC-1201-2"), result.stderr);
      assert.ok(result.stderr.includes(list || "Missing tag list"), result.stderr);
      assert.doesNotMatch(result.stderr, /Missing negative tag/, list);
    }
  }
});

test("Review corners: strict takes the final physical line after joining WHEN and THEN", () => {
  const run = readinessRunner();
  for (const wrapped of [
    negative.replace(" THEN ", "\n  THEN "),
    negative.replace(" (auto, negative)", "\n  (auto, negative)"),
  ]) {
    assert.deepEqual(run(issue(fields, wrapped), ["--strict"]), { status: 0, stderr: "" });
  }
  for (const wrapped of [
    negative.replace("(auto, negative)", "(auto,\n  negative)"),
    negative.replace(" THEN ", " (agent)\n  THEN ").replace(" (auto, negative)", ""),
  ]) {
    const result = run(issue(fields, wrapped), ["--strict"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /AC-1201-1.*Missing tag list/);
  }
});

test("AC-1201-1: strict names conflicts between either explicit agent label and an auto suffix", () => {
  const run = readinessRunner();
  for (const label of ["`agent` AC-1201-1", "AC-1201-1 (agent)"]) {
    const body = issue(fields, negative.replace("AC-1201-1", label));
    const result = run(body, ["--strict"]);
    assert.equal(result.status, 1, label);
    assert.match(result.stderr, /AC-1201-1:.*agent.*conflicts.*auto/, label);
  }
});

test("AC-1201-1: strict rejects and names acceptance checks with HTML comments", () => {
  const run = readinessRunner();
  for (const check of [
    negative.replace("(auto, negative)", "(auto,<!--\n--> negative)"),
    negative.replace("(auto, negative)", "(auto,<!-- note --> negative)"),
    negative.replace(" THEN ", " <!-- note --> THEN "),
    negative.replace(" THEN ", "\n  <!-- note --> THEN "),
    negative + " <!-- trailing -->",
    negative + "\r<!-- trailing -->",
  ]) {
    const result = run(issue(fields, check), ["--strict"]);
    assert.equal(result.status, 1, check);
    assert.match(result.stderr, /AC-1201-1:.*HTML comment/, check);
  }
});

test("AC-1201-1: strict requires a visible THEN result even with a canonical tag", () => {
  const run = readinessRunner();
  for (const marker of ["**", "__", "`", "** __ `"]) {
    const check = negative.replace("it shows the empty state.", marker);
    const result = run(issue(fields, check), ["--strict"]);
    assert.equal(result.status, 1, check);
    assert.match(result.stderr, /AC-1201-1:.*THEN result/, check);
    assert.match(result.stderr, /Missing negative tag on an acceptance check/, check);
  }
  const result = run(issue(fields, `${negative}\n- AC-1201-2: WHEN the list loads THEN ** (auto)`), ["--strict"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /AC-1201-2:.*THEN result/);
  assert.doesNotMatch(result.stderr, /Missing negative tag/);
});

test("AC-1201-1: WHEN the only negative tag is under Out of scope THEN strict readiness rejects it", () => {
  const run = readinessRunner();
  for (const heading of ["Out of scope", "Not in scope", "Non-goals", "Out-of-scope:"]) {
    const body = `${fields.join("\n")}\n\n${checks}\n## ${heading}\n\n${negative}\n`;
    assert.deepEqual(run(body, ["--strict"]), { status: 1, stderr: "Missing negative tag on an acceptance check.\n" }, heading);
  }
});

test("AC-1201-2: WHEN Reproduce is absent at column 0 outside fences THEN strict readiness names it", () => {
  const run = readinessRunner();
  const [caller, boundary, reproduce] = fields;
  for (const line of [
    "", "Reproduce:   ", `- **${reproduce}**`, `> ${reproduce}`, `    ${reproduce}`,
    `- Example:\n    ~~~md\n    ${reproduce}\n    ~~~`,
    `\`\`\`md\n${reproduce}\n\`\`\``,
    `~~~~md\n~~~\n\`\`\`\n    ~~~~\n${reproduce}\n~~~~`,
    `~~~\n${reproduce}`,
  ]) {
    const body = issue([caller, boundary], negative) + "\n" + line;
    const result = run(body, ["--strict", "-"]);
    assert.equal(result.status, 1, line);
    assert.match(result.stderr, /^Missing Reproduce: line\./, line);
    assert.doesNotMatch(result.stderr, /negative tag/, line);
  }
});

test("AC-1201-2: fences indented zero to three spaces hide column-0 labels", () => {
  const [caller, boundary, reproduce] = fields;
  const run = readinessRunner();
  for (const marker of ["~~~", "```"]) {
    for (const spaces of [0, 1, 2, 3]) {
      const fence = " ".repeat(spaces) + marker;
      const body = issue([caller, boundary], negative) + `\n${fence}md\n${reproduce}\n${fence}\n`;
      assert.deepEqual(run(body, ["--strict"]), { status: 1, stderr: "Missing Reproduce: line.\n" });
    }
  }
});

test("AC-1201-2: strict rejects and names label lines with hidden or comment-bearing values", () => {
  const run = readinessRunner();
  for (const [index, line] of fields.entries()) {
    const label = line.slice(0, line.indexOf(":") + 1);
    const cases = [
      `${label} <!-- add setup later -->`,
      `<!--\n${line}\n-->`,
      `${line} <!-- note -->`,
      `<!-- note -->${line}`,
    ];
    for (const example of cases) {
      const markers = fields.with(index, example);
      const result = run(issue(markers, negative), ["--strict"]);
      assert.equal(result.status, 1, example);
      assert.ok(result.stderr.includes(`${label} line contains an HTML comment`), result.stderr);
    }
  }
});

test("AC-1201-3: WHEN the three labels and a negative-tagged AC are present THEN both modes pass", () => {
  const run = readinessRunner();
  const path = join(tmp(), "issue body.md");
  for (const body of [
    issue(fields, negative),
    issue(fields, negative.replace("auto, negative)", "agent, negative)  ")).replaceAll("\n", "\r\n"),
    `~~~md\n${fields.join("\n")}\n  ~~~~ \t\n\n${issue(fields, negative)}`,
    `- Example:\n    \`\`\`md\n    ${fields[2]}\n    \`\`\`\n\n${issue(fields, negative)}`,
  ]) {
    writeFileSync(path, body);
    assert.deepEqual(run("", [path]), { status: 0, stderr: "" });
    assert.deepEqual(run("", ["--strict", path]), { status: 0, stderr: "" });
  }

  assert.deepEqual(run(`${fields.join("\n")}\n\n${negative}\n`, ["--strict"]), { status: 0, stderr: "" });
  for (const [index, line] of fields.entries()) {
    const label = line.slice(0, line.indexOf(":") + 1);
    for (const markers of [fields.filter((_, i) => i !== index), [...fields, line], [...fields, label]]) {
      const result = run(issue(markers, negative), ["--strict"]);
      assert.equal(result.status, 1, result.stderr);
      assert.ok(result.stderr.includes(label), result.stderr);
    }
  }
});

test("AC-1201-3: strict ignores comment markers and markup in unrelated prose", () => {
  const run = readinessRunner();
  for (const context of [
    "The literal `<!--` starts a comment.",
    "The literal <!-- starts a comment.",
    "The example uses <span> and &nbsp;.",
  ]) {
    assert.deepEqual(run(context + "\n\n" + issue(fields, negative), ["--strict"]), { status: 0, stderr: "" }, context);
  }
});

test("AC-1201-2: strict names label values with markup or without visible words", () => {
  const run = readinessRunner();
  for (const value of ["&nbsp;", "Use &#160; in the fixture.", "Setup <span>", "<span></span>", "** __ ` !!!"]) {
    const body = issue(fields.with(2, "Reproduce: " + value), negative);
    const result = run(body, ["--strict"]);
    assert.equal(result.status, 1, value);
    assert.match(result.stderr, /Reproduce: line/, value);
    assert.doesNotMatch(result.stderr, /Missing negative tag/, value);
  }
});

test("AC-1201-1: strict names a THEN containing an angle bracket or an entity", () => {
  const run = readinessRunner();
  for (const resultText of ["it shows the empty state. <span>", "<span></span>", "it stays empty &nbsp;", "the count is < 1", "&#160;"]) {
    const check = negative.replace("it shows the empty state.", resultText);
    const result = run(issue(fields, check), ["--strict"]);
    assert.equal(result.status, 1, check);
    assert.match(result.stderr, /AC-1201-1:.*(?:<|entity|HTML)/, check);
    assert.match(result.stderr, /Missing negative tag on an acceptance check/, check);
  }
});

test("AC-1201-4: WHEN the issues skill is read THEN it lists the fixed form and shows one complete example", () => {
  const issues = readFileSync(new URL("SKILL.md", skill), "utf8");
  const [instructions, following = ""] = issues.split("**Example issue fields**");
  const example = following.match(/```\w*\n([\s\S]*?)\n[ \t]*```/)?.[1].replace(/^ {5}/gm, "") ?? "";
  for (const line of fields) {
    const label = line.slice(0, line.indexOf(":") + 1);
    assert.ok(instructions.includes(`\`${label}\``), `Missing instruction for ${label}`);
    assert.ok(example.split("\n").some((entry) => entry.startsWith(`${label} `)), `Missing example for ${label}`);
  }
  assert.match(instructions, /column 0/);
  assert.match(instructions, /^[ \t]*- Write at least one negative WHEN\/THEN check\b/m, "Missing required negative check instruction");
  assert.match(issues, /check-issue-readiness\.mjs --strict <body-file>/);
  assert.match(example, /^- AC-\d+-\d+: WHEN .+ THEN .+ \(auto, negative\)$/m);
  assert.deepEqual(readinessRunner()(example, ["--strict"]), { status: 0, stderr: "" });
});

test("strict readiness documents the linear field scan and the shared reader's existing cost", () => {
  const issues = readFileSync(new URL("SKILL.md", skill), "utf8");
  assert.match(issues, /column-0 field marker scan makes one linear pass/i);
  assert.match(issues, /shared reader parses acceptance checks at its existing cost/i);
});

test("AC-1201-5: WHEN an older issue lacks the markers THEN default readiness warns once and preserves its exit status", () => {
  const run = readinessRunner();
  const ready = run(`${checks}\n${scope}`);
  assert.equal(ready.status, 0, ready.stderr);
  const lines = ready.stderr.trim().split("\n");
  assert.equal(lines.length, 1, ready.stderr);
  assert.match(lines[0], /^Warning: .*Callers rely on:.*Boundary:.*Reproduce:.*negative tag/);

  const unready = run(scope);
  assert.equal(unready.status, 1, unready.stderr);
  assert.equal(unready.stderr, `Missing acceptance checks. Add AC-<issue>-<n>: WHEN <situation> THEN <result>.\n${ready.stderr}`);
});

let sample = 0;
async function timeReadiness(entry, args, path) {
  const sampleUrl = new URL(entry);
  sampleUrl.searchParams.set("sample", String(sample++));
  const { argv, exitCode } = process;
  process.argv = [process.execPath, fileURLToPath(entry), ...args, path];
  try {
    const start = cpuMicros();
    // Re-run the CLI entry each time without measuring Node startup.
    await import(sampleUrl.href);
    const cpu = cpuMicros() - start;
    assert.equal(process.exitCode, 0);
    assert.ok(cpu > 0, `Invalid CPU reading (${cpu})`);
    return cpu;
  } finally {
    process.argv = argv;
    process.exitCode = exitCode;
  }
}

async function medianReadinessRatio(path, args, pairs) {
  const main = () => timeReadiness(baseline, [], path);
  const candidate = () => timeReadiness(script, baseControl ? [] : args, path);
  await main();
  await candidate();
  const ratios = [];
  for (let pair = 0; pair < pairs; pair += 1) {
    // Pair CPU readings on the same input. Alternate order to reduce warm-cache bias.
    if (pair % 2) {
      const after = await candidate();
      ratios.push(after / await main());
    } else {
      const before = await main();
      ratios.push(await candidate() / before);
    }
  }
  return ratios.toSorted((a, b) => a - b)[Math.floor(pairs / 2)];
}

test("AC-1201-6: WHEN an issue has thousands of unfenced context lines THEN strict readiness uses at most 1.5× main's default CPU time", async (t) => {
  const path = join(tmp(), "issue.md");
  for (const count of [2_000, 4_000, 8_000]) {
    writeFileSync(path, "List context.\n".repeat(count) + issue(fields, negative));
    const median = await medianReadinessRatio(path, ["--strict"], 5);
    const detail = `${count} unfenced lines, ${baseControl ? "base control" : "--strict"}: ${median.toFixed(2)}× main default CPU (median of five pairs)`;
    t.diagnostic(detail);
    assert.ok(median <= 1.5, detail);
  }
});

test("both readiness modes use at most twice main's CPU time on large inputs", async (t) => {
  const path = join(tmp(), "issue.md");
  const complete = issue(fields, negative);
  // This large-input case exercises a body with many fenced examples.
  const section = "List context.\n".repeat(247) + "~~~md\nExample.\n~~~\n";
  const tail = 250 - complete.trimEnd().split("\n").length;
  const lines = section.repeat(199) + "List context.\n".repeat(tail) + complete;
  const quotes = issue(fields, negative.replace("shows the empty state.", `shows ${"“".repeat(50_000)}.`));

  for (const [shape, body] of [["50,000 lines", lines], ["50,000 unmatched quotes", quotes]]) {
    writeFileSync(path, body);
    for (const args of [[], ["--strict"]]) {
      const median = await medianReadinessRatio(path, args, 3);
      const detail = `${shape}, ${baseControl ? "base control" : args[0] ?? "default"}: ${median.toFixed(2)}× main CPU (median of three pairs)`;
      t.diagnostic(detail);
      assert.ok(median <= 2, detail);
    }
  }
});
