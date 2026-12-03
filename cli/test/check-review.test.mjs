import assert from "node:assert/strict";
import { test } from "node:test";
import { canonical } from "../../.agents/skills/coordinate/scripts/insights-land.mjs";
import { parseLine } from "../src/insights-record.mjs";
import { block, check, draft, fails, FIRST, footer, header, NICE, passes, SECOND, SHA, STOP } from "./check-review-fixtures.mjs";

const CHANGES = { verdict: "changes", must: 2 };
const GOOD = draft([FIRST, SECOND], CHANGES);

test("AC-1325-1: WHEN two numbered must fixes are complete THEN the verdict passes", () => {
  passes(check(GOOD));
  passes(check(draft([FIRST, { ...SECOND, number: 4, category: "bypass" }], CHANGES)));
});

test("AC-1325-2: WHEN finding 2 is invalid THEN the checker names finding 2", () => {
  const missing = Object.fromEntries(Object.keys(SECOND).map((key) => [key, undefined]));
  const invalid = [
    ...Object.entries(missing).map(([key, value]) => ({ ...SECOND, [key]: value })),
    { ...SECOND, extra: "unexpected" }, { ...SECOND, category: "tests" },
    { ...SECOND, number: 1 }, { ...SECOND, number: 1.5 }, { ...SECOND, number: "2" },
    { ...SECOND, kind: "blocker" }, null, [], "not an object",
    ...["", "   ", "\u2800", "\u034f", "\u0301", "\u200b", "e\u202ex", "e\u0001x", "e\ud800", 42, null]
      .map((evidence) => ({ ...SECOND, evidence })),
  ];
  for (const finding of invalid) {
    fails(check(draft([FIRST, finding], CHANGES)), /finding 2:/);
  }
  fails(check(draft([{ ...FIRST, number: 3 }, SECOND], CHANGES)), /finding 2:.*number/);
});

test("AC-1325-2: WHEN findings are malformed JSON or the root is not an array THEN the checker fails", () => {
  fails(check(GOOD.replace(block([FIRST, SECOND]), "```findings\n[{\n```")), /valid JSON/);
  fails(check(draft({ finding: FIRST }, CHANGES)), /JSON array/);
});

test("AC-1325-3: WHEN approval is empty or lists follow-ups with integer issues THEN it passes", () => {
  passes(check(draft([])));
  passes(check(draft([NICE, { ...NICE, number: 2, issue: 42 }], { nice: 2 })));
  for (const issue of [undefined, 1.5, "123", 0, -1]) {
    fails(check(draft([{ ...NICE, issue }], { nice: 1 })), /finding 1:.*issue/);
  }
  fails(check(draft([{ ...NICE, category: "regression" }], { nice: 1 })), /finding 1:.*category/);
});

test("AC-1325-4: WHEN a mandatory stop has no category or issue THEN it counts toward must", () => {
  const changes = { verdict: "changes", must: 1 };
  passes(check(draft([STOP], changes)));
  fails(check(draft([{ ...STOP, category: "broken-check" }], changes)), /finding 1:.*category/);
  fails(check(draft([{ ...STOP, issue: 123 }], changes)), /finding 1:.*issue/);
});

test("Fence and prose: an exact top-level findings fence leaves Markdown prose free", () => {
  const quoted = "> - Supporting excerpt\n>   ```md\n>   1. **must fix** decoy\n>   ```";
  const prose = [
    "> - Supporting excerpt\n>   1. **must fix** decoy",
    "````md\n```\n2. **must fix** decoy\n`````",
    "Evidence for 77: free prose",
  ].join("\n\n");
  const alternative = "~~~~ findings \t\n  []\n ~~~~~ \t";
  passes(check([header("pass"), prose, alternative, footer()].join("\n")));
  // Since round 2 of #1325 a fence inside a quote is refused: fences start at column 0.
  fails(check([header("pass"), quoted, alternative, footer()].join("\n")), /line 5: start code fences at column 0/);
  passes(check(draft([{ ...NICE, evidence: "The literal text is <a>&thinsp;</a>." }], { nice: 1 })));
});

test("AC-1325-6: WHEN the findings block is missing, repeated, unclosed, quoted or nested THEN the check fails", () => {
  const valid = block([]);
  const wrapped = [
    valid.replace(/^/gm, "> "), valid.replace(/^/gm, "  >> "),
    valid.replace(/^/gm, "    "), valid.replace(/^/gm, "\t"),
    `~~~~text\n${valid}\n~~~~`, "````text\n" + valid + "\n````",
  ];
  for (const example of wrapped) {
    for (const body of [example, `${valid}\n\n${example}`]) {
      fails(check([header("pass"), body, footer()].join("\n")), /top-level findings|start code fences at column 0/);
    }
  }
  for (const body of ["", "```findings extra\n[]\n```", "```findings\n[]", "````findings\n[]\n```", "```findings\n[]\n~~~"]) {
    fails(check([header("pass"), body, footer()].join("\n")), /findings block/);
  }
  fails(check([header("pass"), valid, valid, footer()].join("\n")), /exactly one findings block/);
});

test("AC-1325-6: WHEN the only findings block sits in a list item THEN the check fails", () => {
  const nested = `- Review notes\n\n${block([]).replace(/^/gm, "  ")}`;
  fails(check([header("pass"), nested, footer()].join("\n")), /top-level findings|start code fences at column 0/);
});

const lineOf = (lines, line) => lines.indexOf(line) + 1;

test("AC-1325-6: WHEN a fence opens indented or after a quote or list marker THEN the check fails and names the line", () => {
  const hidden = [
    ["- a", "  ```", "  x", "<div>", block([]), footer()],
    ["- a", "  ```", "  x", "<!--", "```", block([]), "-->", footer()],
  ];
  for (const body of hidden) {
    const lines = [header("pass"), ...body].join("\n").split("\n");
    fails(check(lines.join("\n")), new RegExp(`line ${lineOf(lines, "  ```")}: start code fences at column 0`));
  }
  for (const opener of [" ```", "   ~~~", "> ```", "- ```", "1. ~~~", "> - ```"]) {
    const lines = [header("pass"), opener, "x", opener.trim(), block([]), footer()].join("\n").split("\n");
    fails(check(lines.join("\n")), new RegExp(`line ${lineOf(lines, opener)}: start code fences at column 0`));
  }
});

test("AC-1325-8: WHEN a draft has a lone carriage return THEN the check fails and names the line", () => {
  for (const line of ["text\r<div>", `x\r${block([])}`]) {
    const lines = [header("pass"), block([]), line, footer()].join("\n").split("\n");
    const message = new RegExp(`line ${lineOf(lines, line.split("\n")[0])}: a lone carriage return is not allowed`);
    fails(check(lines.join("\n")), message);
  }
  passes(check(draft([]).replace(/\n/g, "\r\n")));
});

test("AC-1325-8: WHEN raw HTML follows a quote or list marker THEN the check fails and names the line", () => {
  for (const html of ["> <div>", "- <!-- x", "1. <div>", "> - <pre>"]) {
    const lines = [header("pass"), block([]), "Intro", html, footer()].join("\n").split("\n");
    fails(check(lines.join("\n")), new RegExp(`line ${lineOf(lines, html)}: raw HTML`));
  }
  const plain = ["> quoted text", "- item", "1. step", "2) step", "> - nested item", "> > deep"].join("\n");
  passes(check([header("pass"), plain, "", block([]), footer()].join("\n")));
});

const HTML_FORMS = ["<em>x</em>", "<pre>", "<div>", "</div>", "<!-- -->", "<!DOCTYPE html>", "<?x", "   <div>", "\t<!-- x"];

test("AC-1325-8: WHEN a raw HTML line sits outside a code fence THEN the check fails and names the line", () => {
  for (const html of HTML_FORMS) {
    const lines = [header("pass"), block([]), "", "Intro", html, "", block([]), footer(), ""].join("\n").split("\n");
    const at = lines.indexOf(html) + 1;
    const message = new RegExp(`line ${at}: raw HTML .*plain Markdown`);
    fails(check(lines.join("\n")), message);
    fails(check(lines.join("\r\n")), message);
    fails(check([header("pass"), html, block([]), footer()].join("\n")), /raw HTML/);
  }
});

test("AC-1325-8: WHEN a line only resembles the generated record THEN it is refused as raw HTML", () => {
  const record = footer().trim();
  const nearMisses = [
    "<!-- onrails-review x -->",
    `${record} text`,
    ` ${record}`,
    `${record.slice(0, -4)} --> <div> -->`,
    `<!-- onrails-insights a --> <div> <!-- onrails-insights b -->`,
  ];
  for (const line of nearMisses) {
    const lines = [header("pass"), block([]), line, footer()].join("\n").split("\n");
    fails(check(lines.join("\n")), new RegExp(`line ${lines.indexOf(line) + 1}: raw HTML`));
  }
  passes(check([header("pass"), block([]), footer()].join("\n")));
});

test("AC-1325-8: WHEN the same HTML sits in a code fence or inline code THEN the check passes", () => {
  for (const html of HTML_FORMS) {
    const fenced = ["```text", "Intro", html, "```", "~~~", html, "~~~"].join("\n");
    const inline = `Intro \`${html.trim()}\` and *${html.trim().length}*`;
    passes(check([header("pass"), fenced, inline, block([]), footer()].join("\n")));
  }
});

test("AC-1330-1: WHEN a prose line holds raw HTML after other text THEN the check fails and names the line", () => {
  const record = footer().trim();
  const mid = [
    "text <!-- x", "see <em>this</em>", "[^1]: <div>", "a </b>", "x <!DOCTYPE html>", "y <?php", `Record: ${record}`,
    "a `b` and <em>", "an unclosed `` run <em>", "escaped \\`<em>\\`",
  ];
  for (const line of mid) {
    const lines = [header("pass"), block([]), "Intro", line, footer()].join("\n").split("\n");
    fails(check(lines.join("\n")), new RegExp(`line ${lineOf(lines, line)}: raw HTML .*plain Markdown`));
  }
  // A span left open may close on the next line of the paragraph, which shifts the pairs there.
  const across = [header("pass"), block([]), "x `y", "z` <em> `w`", footer()].join("\n").split("\n");
  fails(check(across.join("\n")), new RegExp(`line ${lineOf(across, "z` <em> `w`")}: raw HTML`));
});

test("AC-1330-2: WHEN the same text sits in inline code, or a < b appears in prose THEN the check passes", () => {
  const prose = [
    "Intro `text <!-- x` and `see <em>this</em>`", "Note `[^1]: <div>`, `a </b>`, `x <!DOCTYPE html>` and `y <?php`",
    "A span with a backtick: ``a ` <div>``", "a < b", "x <3", "a <- b",
  ];
  for (const line of prose) passes(check([header("pass"), line, "", block([]), footer()].join("\n")));
  passes(check([header("pass"), "Open `x", "", "Then `<em>` again", "", block([]), footer()].join("\n")));
});

test("Footer agreement: a valid reader footer must match the SHA, verdict and both counts", () => {
  const prefix = [header("changes"), block([FIRST, SECOND])].join("\n");
  for (const values of [{ sha: "d".repeat(40) }, { verdict: "pass" }, { must: 1 }, { nice: 1 }]) {
    const line = footer({ verdict: "changes", must: 2, ...values });
    fails(check(`${prefix}\n${line}\n`), new RegExp(`review footer.*${Object.keys(values)[0]}`));
  }
  for (const round of [undefined, -1, "1", 1.5]) {
    fails(check(`${prefix}\n${footer({ round, verdict: "changes", must: 2 })}\n`), /footer.*invalid/);
  }
  fails(check(prefix), /review footer is required/);
  fails(check(`${prefix}\n<!-- onrails-insights {broken} -->\n`), /footer.*invalid/);
  const valid = footer({ verdict: "changes", must: 2 });
  fails(check(`${prefix}\n${valid}\n${footer({ verdict: "changes", must: 1 })}\n`), /review footer/);
  // Since #1330 a bare record after text is raw HTML; in inline code harvest still reads it.
  fails(check(`${prefix}\n${valid}\nAnother record: \`${footer({ verdict: "changes", must: 1 })}\`\n`), /review footer/);
  passes(check(draft([{ ...NICE, evidence: "A sample <!-- onrails-insights {example} --> appears in the file." }], { nice: 1 })));
});

test("AC-1325-7: WHEN the footer names another PR or no PR THEN the check fails", () => {
  const prefix = [header("pass"), block([])].join("\n");
  fails(check(`${prefix}\n${footer({ pr: 41 })}\n`), /review footer.*pr.*40/);
  fails(check(`${prefix}\n${footer({ pr: undefined, issue: 1177 })}\n`), /review footer.*pr.*40/);
  passes(check(`${prefix}\n${footer({ pr: 41 })}\n`, { pr: 41 }));
});

test("AC-1325-7: WHEN the footer record is 16,384 bytes THEN it passes, and at 16,385 it fails", () => {
  const prefix = [header("pass"), block([])].join("\n");
  const bytes = (line) => {
    const record = parseLine(line);
    assert.ok(record, "test footer must be accepted by the reader");
    return Buffer.byteLength(canonical(record));
  };
  const categories = Array(1235).fill("tests");
  const padding = 16384 - bytes(footer({ categories: [...categories, "é"] }));
  const lastCategory = "é" + "x".repeat(padding);
  const exact = footer({ categories: [...categories, lastCategory] });
  const oversized = footer({ categories: [...categories, `${lastCategory}x`] });
  assert.equal(bytes(exact), 16384);
  assert.equal(bytes(oversized), 16385);
  passes(check(`${prefix}\n${exact}\n`));
  fails(check(`${prefix}\n${oversized}\n`), /review footer.*16384 bytes/);
});

test("Footer agreement: reject a wrong head or a verdict that contradicts its findings", () => {
  fails(check(GOOD, { sha: "d".repeat(40) }), /first Code review: line.*head/);
  fails(check(`\ufeff${GOOD}`), /first Code review: line.*head/);
  fails(check(draft([FIRST], { must: 1 })), /approve.*blocking/);
  fails(check(draft([], { verdict: "changes" })), /request changes.*blocking/);
  passes(check(GOOD, { sha: SHA }));
});
