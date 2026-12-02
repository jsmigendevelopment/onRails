import { test } from "node:test";
import { block, check, draft, fails, FIRST, footer, header, NICE, passes, SECOND, SHA, STOP } from "./check-review-fixtures.mjs";

const CHANGES = { verdict: "changes", must: 2 };
const GOOD = draft([FIRST, SECOND], CHANGES);

test("AC-1177-1: WHEN two numbered must fixes are complete THEN the verdict passes", () => {
  passes(check(GOOD));
  passes(check(draft([FIRST, { ...SECOND, number: 4, category: "bypass" }], CHANGES)));
});

test("AC-1177-2: WHEN finding 2 is invalid THEN the checker names finding 2", () => {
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

test("AC-1177-2: WHEN findings are malformed JSON or the root is not an array THEN the checker fails", () => {
  fails(check(GOOD.replace(block([FIRST, SECOND]), "```findings\n[{\n```")), /valid JSON/);
  fails(check(draft({ finding: FIRST }, CHANGES)), /JSON array/);
});

test("AC-1177-3: WHEN approval is empty or lists follow-ups with integer issues THEN it passes", () => {
  passes(check(draft([])));
  passes(check(draft([NICE, { ...NICE, number: 2, issue: 42 }], { nice: 2 })));
  for (const issue of [undefined, 1.5, "123", 0, -1]) {
    fails(check(draft([{ ...NICE, issue }], { nice: 1 })), /finding 1:.*issue/);
  }
  fails(check(draft([{ ...NICE, category: "regression" }], { nice: 1 })), /finding 1:.*category/);
});

test("AC-1177-4: WHEN a mandatory stop has no category or issue THEN it counts toward must", () => {
  const changes = { verdict: "changes", must: 1 };
  passes(check(draft([STOP], changes)));
  fails(check(draft([{ ...STOP, category: "broken-check" }], changes)), /finding 1:.*category/);
  fails(check(draft([{ ...STOP, issue: 123 }], changes)), /finding 1:.*issue/);
});

test("Fence and prose: an exact top-level findings fence leaves Markdown and HTML prose free", () => {
  const prose = [
    "> - Supporting excerpt\n>   ```md\n>   1. **must fix** decoy\n>   ```",
    "````md\n```\n2. **must fix** decoy\n`````",
    "<details>\n1. **must fix** &thinsp;\n</details>",
    "Evidence for 77: free prose",
  ].join("\n\n");
  const alternative = "   ~~~~ findings \t\n  []\n ~~~~~ \t";
  passes(check([header("pass"), prose, alternative, footer()].join("\n")));
  passes(check(draft([{ ...NICE, evidence: "The literal text is <a>&thinsp;</a>." }], { nice: 1 })));
});

test("Fence and prose: missing, repeated, unclosed, quoted and nested findings fail", () => {
  const valid = block([]);
  const wrapped = [
    valid.replace(/^/gm, "> "), valid.replace(/^/gm, "  >> "),
    valid.replace(/^/gm, "    "), valid.replace(/^/gm, "\t"),
    `~~~~text\n${valid}\n~~~~`, "````text\n" + valid + "\n````",
  ];
  for (const example of wrapped) {
    for (const body of [example, `${valid}\n\n${example}`]) {
      fails(check([header("pass"), body, footer()].join("\n")), /top-level findings/);
    }
  }
  for (const body of ["", "```findings extra\n[]\n```", "```findings\n[]", "````findings\n[]\n```", "```findings\n[]\n~~~"]) {
    fails(check([header("pass"), body, footer()].join("\n")), /findings block/);
  }
  fails(check([header("pass"), valid, valid, footer()].join("\n")), /exactly one findings block/);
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
  fails(check(`${prefix}\n${valid}\nAnother record: ${footer({ verdict: "changes", must: 1 })}\n`), /review footer/);
  passes(check(draft([{ ...NICE, evidence: "A sample <!-- onrails-insights {example} --> appears in the file." }], { nice: 1 })));
});

test("Footer agreement: reject a wrong head or a verdict that contradicts its findings", () => {
  fails(check(GOOD, { sha: "d".repeat(40) }), /first Code review: line.*head/);
  fails(check(`\ufeff${GOOD}`), /first Code review: line.*head/);
  fails(check(draft([FIRST], { must: 1 })), /approve.*blocking/);
  fails(check(draft([], { verdict: "changes" })), /request changes.*blocking/);
  passes(check(GOOD, { sha: SHA }));
});
