// #3973 slice 2: references/slicing.md, read when a planned step is too big, says the same in fewer bytes. The test
// walks the case (a step's line estimate is 1,000 or more) from the checker row to the cutting methods and the
// hamburger, then checks that the numbers to aim for before the build (estimates from the plan checker) stay apart
// from the numbers read after it (measured flow from flow.mjs). A local in-memory control drops one instruction and
// must fail. No network, no live actions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const REF = ".agents/docs/pyramid/references/slicing.md";
// UTF-8 bytes of the file at ca1dc10d (the issue's base), the ceiling the shorter file must stay under.
const BYTES_BEFORE = 5572;

const read = () => readFileSync(`${ROOT}${REF}`, "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");

/** One `## ` section's text, heading included, or "" when the heading is gone. */
function section(text, heading) {
  const at = text.indexOf(`\n## ${heading}\n`);
  if (at < 0) return "";
  const next = text.indexOf("\n## ", at + 1);
  return text.slice(at + 1, next < 0 ? undefined : next);
}

// Headings callers and readers rely on, in order.
const HEADINGS = ["The picture", "The line estimate", "Seven ways to cut", "Still too big? The hamburger",
  "What isn't a step", "When the checker fails", "Thin enough? The numbers"];
const WAYS = ["By verb.", "By path.", "By rule.", "By data.", "By state.", "By screen.", "Plain before nice."];

/** Problems on the over-estimate path, or [] when the reader finds the cuts and tells estimates from measurements. */
function problems(text) {
  const out = [];
  let at = -1;
  for (const h of HEADINGS) {
    const next = text.indexOf(`\n## ${h}\n`, at + 1);
    if (next < 0) out.push(`heading missing or out of order: ${h}`);
    else at = next;
  }
  // The trigger: an over-estimate in the checker table sends the reader to the seven ways.
  const checker = section(text, "When the checker fails");
  const row = checker.split("\n").find((l) => l.includes("\"the line estimate is N lines, 1,000 or more\"")) ?? "";
  if (!/Cut with the seven ways/.test(row)) out.push("the over-estimate row does not send the reader to the seven ways");
  if (!/own estimate/.test(row)) out.push("the over-estimate row drops the per-step estimate");
  const estimate = section(text, "The line estimate");
  if (!/At 1,000 or more, cut the step again/.test(estimate)) out.push("the estimate section lost the 1,000 cut-again rule");
  if (!/`about 300 lines`, `250-400 lines` or `~0\.6k loc`/.test(estimate)) out.push("the estimate shapes are gone");
  if (!/`exception: <reason>`/.test(estimate)) out.push("the exception form is gone");
  // The cutting methods, in order, then the hamburger for what is still too big.
  const ways = section(text, "Seven ways to cut");
  let w = -1;
  WAYS.forEach((name, i) => {
    const next = ways.indexOf(`${i + 1}. **${name}**`, w + 1);
    if (next < 0) out.push(`cutting method missing: ${name}`);
    else w = next;
  });
  if (!/Stop at the first one that gives steps of size 4 or under/.test(ways)) out.push("the stop rule is gone");
  const burger = section(text, "Still too big? The hamburger");
  if (!/crudest/.test(burger) || !/later step/.test(burger)) out.push("the hamburger lost its crudest-first rule");
  // Estimates before the build and measured flow after it stay two separate lists with their own sources.
  const numbers = section(text, "Thin enough? The numbers");
  const before = numbers.split("\n").find((l) => l.startsWith("**Before the build,**")) ?? "";
  const after = numbers.split("\n").find((l) => l.startsWith("**After the build,**")) ?? "";
  if (!before) out.push("no before-the-build list");
  if (!after) out.push("no after-the-build list");
  if (before && !/estimates from the checker's last line/.test(before)) out.push("the before list is not marked as estimates");
  if (before && !/every line estimate under 1,000/.test(before)) out.push("the before list lost the estimate ceiling");
  if (before && /flow\.mjs/.test(before)) out.push("the before list cites the flow measurement");
  if (after && !/measured flow from `node \.agents\/skills\/coordinate\/scripts\/flow\.mjs` at the gate/.test(after)) {
    out.push("the after list is not the measured flow");
  }
  if (after && !/median pull request of about 200 changed lines/.test(after)) out.push("the after list lost the measured median");
  if (after && /checker/.test(after)) out.push("the after list cites the plan checker");
  if (!/Off on the second list\? Cut the next pass thinner\./.test(numbers)) out.push("the follow-up for a bad measurement is gone");
  return out;
}

test("AC-2: WHEN a planned change exceeds the estimate THEN the reader finds the cutting methods and tells estimates from measured flow, in fewer bytes", () => {
  const text = read();
  assert.deepEqual(problems(text), [], "the over-estimate path is complete");
  assert.ok(bytes(text) < BYTES_BEFORE, `${bytes(text)} B is under ${BYTES_BEFORE} B`);
  // Callers still find it: the entry's References row, and the plan-lines check's wording.
  const entry = readFileSync(`${ROOT}.agents/docs/pyramid/README.md`, "utf8");
  assert.match(entry, /^\| `references\/slicing\.md` \| Cutting a slice into steps, a step won't pass the thin test, /m);
  assert.match(text, /line estimate/);
});

test("AC-2 control: an in-memory copy that drops a required instruction fails", () => {
  const text = read();
  const drop = (from, to) => {
    assert.ok(text.includes(from), `control target present: ${from.slice(0, 40)}`);
    return text.replace(from, to);
  };
  // Drops the cutting methods' pointer from the over-estimate row.
  assert.notDeepEqual(problems(drop("Cut with the seven ways; a big estimate", "Rewrite it; a big estimate")), []);
  // Merges the measured flow into the estimates: the after list loses its source.
  assert.notDeepEqual(problems(drop("measured flow from `node .agents/skills/coordinate/scripts/flow.mjs` at the gate", "from the checker")), []);
  // Drops one of the seven ways.
  assert.notDeepEqual(problems(drop("5. **By state.**", "5. **By mood.**")), []);
});
